import "server-only";

import { createReferenceChunks, referenceContentQuality } from "@/lib/references";
import { retrieveRemoteReferences } from "@/lib/remote-references";
import { tokenize } from "@/lib/text";
import type { ReferenceChunk } from "@/lib/types";

const MAX_QUERY_VARIANTS = 3;
const MAX_SELECTED_CHUNKS = 8;
const MAX_GENERIC_REMOTE_CHUNKS = 8;
const MAX_GENERIC_PER_DOCUMENT = 2;
const MAX_CHUNKS_PER_DOCUMENT = 2;
const MAX_CHUNKS_PER_REPOSITORY = 4;
const MIN_SCORE = 0.18;

type EvidenceBreadth = "enumerated" | "detailed" | "default";

// Questions such as "M0–M7 各自做到哪一步" ask for every item in a series.
// Expand the range into concrete members so middle sections (M1–M6) match the
// question instead of only the endpoints. Only prefixed ranges (M0–M7, v1–v4)
// are expanded; four-digit years and plain numbers stay untouched.
const RANGE_PATTERN = /\b([A-Za-z]{1,3})(\d{1,2})\s*(?:[-–—~～]|至|到|to)\s*(?:([A-Za-z]{1,3}))?(\d{1,2})\b/gi;

function enumeratedRangeTerms(question: string): string[] {
  const terms: string[] = [];
  for (const match of question.matchAll(RANGE_PATTERN)) {
    const prefix = match[1].toLowerCase();
    const endPrefix = (match[3] || match[1]).toLowerCase();
    const start = Number(match[2]);
    const end = Number(match[4]);
    if (prefix !== endPrefix || end < start || end - start > 12) continue;
    for (let value = start; value <= end; value += 1) terms.push(`${prefix}${value}`);
  }
  return unique(terms);
}

function questionBreadth(question: string): EvidenceBreadth {
  if (enumeratedRangeTerms(question).length >= 3) return "enumerated";
  if (STRONG_DETAIL_INTENT.test(question)) return "detailed";
  return "default";
}

// A question that enumerates a series needs one section per item, so it gets a
// larger total budget instead of squeezing those sections out of the default
// eight. Single-subject questions keep the old caps.
function selectionBudget(question: string, external: boolean): {
  total: number;
  perDocument: number;
  perRepository: number;
} {
  const breadth = questionBreadth(question);
  const budget = breadth === "enumerated"
    ? { total: 20, perDocument: 12, perRepository: 24 }
    : breadth === "detailed"
      ? { total: 12, perDocument: 4, perRepository: 6 }
      : { total: MAX_SELECTED_CHUNKS, perDocument: MAX_CHUNKS_PER_DOCUMENT, perRepository: MAX_CHUNKS_PER_REPOSITORY };
  // External product docs are the only source for that question and the answer
  // is spread over several pages, so their repository cap stays wide.
  if (external) budget.perRepository = Math.max(budget.perRepository, 8);
  return budget;
}

function genericRemoteBudget(question: string): { total: number; perDocument: number } {
  const breadth = questionBreadth(question);
  if (breadth === "enumerated") return { total: 24, perDocument: 8 };
  if (breadth === "detailed") return { total: 12, perDocument: 4 };
  return { total: MAX_GENERIC_REMOTE_CHUNKS, perDocument: MAX_GENERIC_PER_DOCUMENT };
}

const DETAIL_INTENT = /哪几|哪些|分别|各自|哪一步|具体|步骤|流程|优先级|机制|原理|细节|怎么|如何|技术栈|用什么|roadmap|结局|第二因子|清单|名单|入口|架构|配置/i;
const STRONG_DETAIL_INTENT = /哪几|哪些|分别|各自|哪一步|步骤|清单|名单|优先级|结局|roadmap|阶段|第二因子|七步|几步/i;
const AMBIGUOUS_ONLY = /^(它|他们|她们|这个|那个|其|另一个)|另一个比|这俩|那两个/i;

const TOPIC_HINTS: Array<[RegExp, string]> = [
  [/第二因子|二步验证|2fa|多因子|mfa|totp|webauthn/i, "second factors TOTP WebAuthn email 2FA recovery key"],
  [/roadmap|里程碑|阶段|m0|m1|m2|m3|m4|m5|m6|m7|做到哪/i, "roadmap milestones M0 M1 M2 M3 M4 M5 M6 M7"],
  [/七步|向导|初始化|bootstrap|wizard|首次使用/i, "bootstrap wizard seven steps deployment path environment self-check secrets initialization artifact sources preflight execute health confirmation"],
  [/路由|优先级|房号|后端|routing|prefix/i, "routing priority room code PreregisterReceive default backend longest prefix"],
  [/结局|好结局|ending/i, "story endings INFORMATION REBELLION TIME good endings"],
  [/技术栈|架构|实现|怎么|如何|原理|stack/i, "architecture implementation stack"],
  [/部署|发布|回滚|制品|deploy|release|rollback/i, "deployment release rollback artifacts"],
  [/皮肤|纹理|skin|texture/i, "skin texture upload storage preview"],
  [/认证|账号|登录|令牌|oauth|auth|token|session/i, "authentication account OAuth2 token session"],
];

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}

function latinTerms(text: string): string[] {
  return unique((text.match(/[A-Za-z][A-Za-z0-9]*(?:[-_][A-Za-z0-9]+)*/g) || [])
    .filter((term) => term.length > 1));
}

function projectNames(localChunks: ReferenceChunk[]): string[] {
  return unique(localChunks
    .filter((chunk) => chunk.documentId === "project-further")
    .map((chunk) => chunk.locator.replace(/（原 .*$/, "").replace(/\s*\([^)]*\)\s*$/, "").trim())
    .filter((name) => name && name !== "Samuel 项目进一步参考" && name !== "Samuel's projects: further reference"));
}

function mentionedProjects(question: string, localChunks: ReferenceChunk[]): string[] {
  const names = projectNames(localChunks);
  const lower = question.toLowerCase();
  const matches = names.filter((name) => lower.includes(name.toLowerCase()));
  const resolved = matches.length > 0
    ? matches
    : names.filter((name) => {
      const base = name.split(/[-_]/)[0];
      return base.length > 3 && lower.includes(base.toLowerCase());
    });
  return resolved.filter((name) => !resolved.some((other) =>
    other !== name && other.toLowerCase().includes(name.toLowerCase())));
}

function topicHints(question: string): string {
  const hints = TOPIC_HINTS
    .filter(([pattern]) => pattern.test(question))
    .map(([, hint]) => hint);
  const ranges = enumeratedRangeTerms(question);
  if (ranges.length > 0) hints.push(ranges.join(" "));
  return hints.length > 0 ? hints.join(" ") : "knowledge docs architecture";
}

const COMMON_ENGLISH_WORDS = new Set([
  "what", "which", "this", "that", "these", "those", "portal", "project", "projects",
  "explain", "english", "can", "you", "your", "start", "with", "should", "please",
  "tell", "about", "and", "the", "for", "how", "why", "is", "are", "was", "were",
  "does", "did", "have", "has", "from", "into", "they", "them", "there", "here",
  "ios", "android", "app", "apps", "mobile", "windows", "linux", "macos",
]);

function properTerms(terms: string[]): string[] {
  return terms.filter((term) =>
    !COMMON_ENGLISH_WORDS.has(term.toLowerCase())
    && (
      /[-_]/.test(term)
      || /[a-z][A-Z]/.test(term)
      || term[0] === term[0].toUpperCase()
    ));
}

// Common external products are often written in lower case in Chinese
// questions ("k8s", "redis", "docker"). Only these known names are treated as
// external entities; arbitrary lower-case English words ("session", "upload")
// stay ordinary query words so local evidence is not discarded.
const LOWERCASE_EXTERNAL_ENTITIES = new Map<string, string>([
  ["k8s", "kubernetes"],
  ["kubernetes", "kubernetes"],
  ["redis", "redis"],
  ["docker", "docker"],
  ["postgres", "postgresql"],
  ["postgresql", "postgresql"],
  ["mysql", "mysql"],
  ["mongodb", "mongodb"],
  ["sqlite", "sqlite"],
  ["nginx", "nginx"],
  ["kafka", "kafka"],
  ["rabbitmq", "rabbitmq"],
  ["elasticsearch", "elasticsearch"],
  ["prometheus", "prometheus"],
  ["grafana", "grafana"],
  ["memcached", "memcached"],
  ["linux", "linux"],
  ["ubuntu", "ubuntu"],
  ["debian", "debian"],
  ["centos", "centos"],
  ["terraform", "terraform"],
  ["ansible", "ansible"],
  ["helm", "helm"],
  ["istio", "istio"],
  ["github", "github"],
  ["gitlab", "gitlab"],
  ["jenkins", "jenkins"],
]);

function firstProperPhrase(question: string): string[] {
  const terms: string[] = [];
  let lastEnd = -1;
  for (const match of question.matchAll(/[A-Za-z][A-Za-z0-9]*(?:[-_][A-Za-z0-9]+)*/g)) {
    const term = match[0];
    const index = match.index ?? 0;
    const proper = term.length > 1
      && !COMMON_ENGLISH_WORDS.has(term.toLowerCase())
      && (/-_/.test(term) || /[a-z][A-Z]/.test(term) || term[0] === term[0].toUpperCase());
    if (!proper) {
      if (terms.length > 0) break;
      continue;
    }
    if (terms.length > 0 && index !== lastEnd + 1) break;
    terms.push(term);
    lastEnd = index + term.length;
  }
  return terms;
}

function externalEntity(question: string, localChunks: ReferenceChunk[]): string {
  const rawTerms = latinTerms(question);
  const canonical = (term: string) => LOWERCASE_EXTERNAL_ENTITIES.get(term.toLowerCase()) || term.toLowerCase();
  // A product name such as "Open WebUI" is one entity. Joining every proper
  // term in the sentence used to produce "open-webui-rag-..." and the repo key
  // could never match; take the first adjacent proper-name run instead.
  const phrase = firstProperPhrase(question);
  const terms = unique(phrase.length > 0
    ? phrase.map(canonical)
    : rawTerms.map((term) => term.toLowerCase()).flatMap((term) => {
      const entity = LOWERCASE_EXTERNAL_ENTITIES.get(term);
      return entity ? [entity] : [];
    }));
  if (terms.length === 0) return "";
  const projects = mentionedProjects(question, localChunks).map((name) => name.toLowerCase());
  const normalizedProjects = projects.map((name) => name.replace(/[^a-z0-9]/g, ""));
  if (projects.length > 0 && terms.some((term) => normalizedProjects.some((project) => project.includes(term.toLowerCase().replace(/[^a-z0-9]/g, ""))))) {
    return "";
  }
  const entity = terms.join(" ").toLowerCase();
  const compact = terms.join("").toLowerCase();
  const known = terms.length === 1
    ? localChunks.some((chunk) => chunk.tokens.includes(terms[0].toLowerCase()))
    : localChunks.some((chunk) => {
      // A multi-word product name only counts as locally known when the chunk's
      // own metadata names it. A passing mention in our research notes must not
      // suppress external retrieval: those notes are not first-hand evidence for
      // the product, and keeping them as "known" made Q26 answer from our own
      // summary instead of Open WebUI's docs.
      const metadata = `${chunk.title} ${chunk.locator} ${chunk.url || ""}`.toLowerCase();
      return metadata.includes(entity) || metadata.includes(compact);
    });
  if (known) return "";
  return terms.join("-").toLowerCase();
}

export function needsProactiveReferences(question: string, localChunks: ReferenceChunk[]): boolean {
  if (AMBIGUOUS_ONLY.test(question.trim())) return false;
  const projects = mentionedProjects(question, localChunks);
  const external = externalEntity(question, localChunks);
  if (projects.length === 0 && !external) return false;
  if (external) return true;
  if (STRONG_DETAIL_INTENT.test(question)) return true;
  if (!DETAIL_INTENT.test(question)) return false;
  const queryTokens = unique(tokenize(question));
  const evidence = new Set(localChunks.flatMap((chunk) => chunk.tokens));
  const coverage = queryTokens.filter((token) => evidence.has(token)).length / Math.max(1, queryTokens.length);
  return coverage < 0.75;
}

export function buildProactiveQueries(question: string, localChunks: ReferenceChunk[]): string[] {
  const variants = [question];
  const projects = mentionedProjects(question, localChunks);
  const hints = topicHints(question);
  for (const project of projects.slice(0, 2)) {
    variants.push(`${project} knowledge 知识库 docs ${hints} latest current`);
  }
  const external = externalEntity(question, localChunks);
  if (external) {
    variants.push(`${external} docs system prompt tools schema RAG context window token history latest current`);
  }
  return unique(variants).slice(0, MAX_QUERY_VARIANTS);
}

function repositoryKey(chunk: ReferenceChunk): string {
  if (!chunk.url) return chunk.documentId;
  try {
    const url = new URL(chunk.url);
    if (url.hostname === "github.com" || url.hostname === "raw.githubusercontent.com") {
      return url.pathname.split("/").filter(Boolean).slice(0, 2).join("/").toLowerCase();
    }
  } catch {
    return chunk.documentId;
  }
  return chunk.documentId;
}

const SCORE_STOP_WORDS = new Set([
  "knowledge", "docs", "doc", "latest", "current", "system", "prompt", "prompts", "tools",
  "tool", "schema", "schemas", "rag", "context", "window", "token", "tokens", "history",
  "architecture", "implementation", "stack", "如何", "怎么", "什么", "哪些", "问题",
]);

export function selectProactiveChunks(
  question: string,
  localChunks: ReferenceChunk[],
  candidates: ReferenceChunk[],
  knownRepositories: Set<string> = new Set(),
): ReferenceChunk[] {
  const projects = mentionedProjects(question, localChunks).map((name) => name.toLowerCase());
  const external = externalEntity(question, localChunks);
  const externalKey = external.replace(/[^a-z0-9]/g, "");
  const externalRepositories = new Set(
    candidates
      .map((chunk) => repoFromUrl(chunk.url))
      .filter((repo) => {
        if (!repo || !externalKey) return false;
        return repo.toLowerCase().replace(/[^a-z0-9]/g, "").startsWith(externalKey);
      })
      .map((repo) => repo.toLowerCase()),
  );
  const evidenceTerms = topicTerms(question);
  const rangeTerms = enumeratedRangeTerms(question);
  const queryTokens = unique([...tokenize(question), ...rangeTerms])
    .filter((token) => token.length > 1 && !SCORE_STOP_WORDS.has(token));
  if (queryTokens.length === 0) return [];

  const uniqueCandidates = [...new Map(candidates.map((chunk) => [chunk.id, chunk])).values()];
  const scored = uniqueCandidates.map((chunk, index) => {
    const identity = `${chunk.url || ""} ${chunk.title} ${chunk.locator}`.toLowerCase();
    const candidateRepo = repoFromUrl(chunk.url).toLowerCase();
    const contentKey = Boolean(externalKey) && chunk.content.toLowerCase().replace(/[^a-z0-9]/g, "").includes(externalKey);
    const translatedReadme = /\/readme\.[a-z]{2,3}\.md$/i.test(chunk.url || "");
    const externalMatch = !externalKey || (!translatedReadme && (externalRepositories.has(candidateRepo) || (!candidateRepo && contentKey)));
    const matched = queryTokens.filter((token) => chunk.tokens.includes(token)).length;
    const coverage = matched / queryTokens.length;
    const topicMatches = evidenceTerms.filter((term) => chunk.tokens.includes(term)).length;
    const projectMatch = projects.some((project) => identity.includes(project))
      && (knownRepositories.size === 0 || knownRepositories.has(candidateRepo) || !candidateRepo);
    const sourceMatch = projects.length === 0
      || !candidateRepo
      || knownRepositories.size === 0
      || knownRepositories.has(candidateRepo);
    const storyBonus = /结局|ending/i.test(question) && /story|good-endings|ending-system/i.test(identity) ? 1 : 0;
    return {
      chunk,
      index,
      coverage,
      projectMatch,
      sourceMatch,
      externalMatch,
      score: coverage + (projectMatch ? 0.75 : 0) + Math.min(1, topicMatches * 0.15) + storyBonus,
    };
  }).filter(({ coverage, projectMatch, sourceMatch, externalMatch }) =>
    sourceMatch && externalMatch && (projectMatch || coverage >= MIN_SCORE));

  scored.sort((a, b) => b.score - a.score || a.index - b.index);

  const selected: ReferenceChunk[] = [];
  const perDocument = new Map<string, number>();
  const perRepository = new Map<string, number>();
  const budget = selectionBudget(question, Boolean(external));
  for (const { chunk } of scored) {
    if (selected.length >= budget.total) break;
    const documentCount = perDocument.get(chunk.documentId) || 0;
    if (documentCount >= budget.perDocument) continue;
    const repositoryCount = perRepository.get(repositoryKey(chunk)) || 0;
    if (repositoryCount >= budget.perRepository) continue;
    perDocument.set(chunk.documentId, documentCount + 1);
    perRepository.set(repositoryKey(chunk), repositoryCount + 1);
    selected.push(chunk);
  }
  return selected;
}

const DOCUMENT_PATH = /\.(?:md|mdx|txt)$/i;
const MAX_DOC_FILES = 12;
const MAX_DOC_BYTES = 40_000;

function repoFromUrl(value: string | undefined): string {
  if (!value) return "";
  try {
    const url = new URL(value);
    if (url.hostname !== "github.com" && url.hostname !== "raw.githubusercontent.com") return "";
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts.length < 2) return "";
    const repo = parts[0] === "repos" ? parts.slice(1, 3) : parts.slice(0, 2);
    if (repo.length < 2) return "";
    return `${repo[0]}/${repo[1].replace(/\.git$/, "")}`;
  } catch {
    return "";
  }
}

function projectRepositoriesFromLocal(question: string, localChunks: ReferenceChunk[]): string[] {
  const repositories: string[] = [];
  for (const project of mentionedProjects(question, localChunks)) {
    const chunk = localChunks.find((item) => item.locator.startsWith(project));
    if (!chunk) continue;
    const urls = chunk.content.match(/https:\/\/github\.com\/[^\s)>]+/g) || [];
    for (const url of urls) {
      const repository = repoFromUrl(url);
      if (repository) {
        repositories.push(repository);
        break;
      }
    }
  }
  return unique(repositories);
}

async function repositoriesForQuestion(
  question: string,
  localChunks: ReferenceChunk[],
  candidates: ReferenceChunk[],
): Promise<string[]> {
  const repositories = projectRepositoriesFromLocal(question, localChunks);
  const external = externalEntity(question, localChunks);
  if (external) {
    const key = external.replace(/[^a-z0-9]/g, "");
    const matches = candidates
      .map((chunk) => ({ chunk, repo: repoFromUrl(chunk.url) }))
      .filter(({ chunk, repo }) => repo && `${chunk.url || ""} ${chunk.title}`.toLowerCase().replace(/[^a-z0-9]/g, "").includes(key));
    matches.sort((a, b) => Number(/docs/i.test(b.repo)) - Number(/docs/i.test(a.repo)));
    for (const match of matches) repositories.push(match.repo);
  }

  return unique(repositories.filter(Boolean)).slice(0, 2);
}

function knownRepositoriesForProjects(question: string, localChunks: ReferenceChunk[]): Set<string> {
  return new Set(projectRepositoriesFromLocal(question, localChunks).map((repository) => repository.toLowerCase()));
}

function documentPathPatterns(question: string): RegExp[] {
  const patterns: RegExp[] = [];
  if (/结局|ending/i.test(question)) patterns.push(/story|ending|good-end/i);
  if (/系统提示|上下文|工具|context|token|prompt|tool|schema/i.test(question)) {
    patterns.push(/context|token|prompt|tool|config|troubleshoot|feature/i);
  }
  if (/七步|向导|初始化|bootstrap|wizard|setup/i.test(question)) patterns.push(/wizard|bootstrap|setup|init|config/i);
  if (/路由|优先级|房号|routing|priority/i.test(question)) patterns.push(/routing|room|code|route/i);
  if (/roadmap|里程碑|阶段/i.test(question)) patterns.push(/roadmap|milestone/i);
  if (/第二因子|认证|账号|auth|factor|2fa|security/i.test(question)) patterns.push(/account|auth|factor|second|security/i);
  return patterns;
}

function topicTerms(question: string): string[] {
  const terms: string[] = [];
  if (/系统提示|上下文|工具|context|token|prompt|tool|schema/i.test(question)) {
    terms.push("context", "token", "prompt", "tool", "schema", "history", "system");
  }
  if (/结局|ending/i.test(question)) {
    terms.push("ending", "good", "information", "rebellion", "time", "共证", "越岭", "无人裁决");
  }
  if (/七步|向导|初始化|bootstrap|wizard|setup/i.test(question)) {
    terms.push("wizard", "bootstrap", "setup", "initialization", "preflight");
  }
  if (/路由|优先级|routing|priority/i.test(question)) {
    terms.push("routing", "priority", "prefix", "default", "preregister");
  }
  if (/roadmap|里程碑|阶段/i.test(question)) terms.push("roadmap", "milestone");
  terms.push(...enumeratedRangeTerms(question));
  if (/第二因子|认证|账号|auth|factor|2fa/i.test(question)) {
    terms.push("second", "factor", "totp", "webauthn", "recovery", "email");
  }
  return unique(terms);
}

async function fetchRepositoryDocs(
  repository: string,
  question: string,
  signal: AbortSignal,
): Promise<ReferenceChunk[]> {
  const token = process.env.GITHUB_TOKEN?.trim();
  const headers: HeadersInit = {
    Accept: "application/vnd.github+json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
  const treeResponse = await fetch(`https://api.github.com/repos/${repository}/git/trees/HEAD?recursive=1`, {
    headers,
    signal,
    cache: "no-store",
  });
  if (!treeResponse.ok) return [];
  const tree = await treeResponse.json() as { tree?: Array<{ path?: string; type?: string }> };
  const patterns = documentPathPatterns(question);
  const paths = (tree.tree || [])
    .filter((entry) => entry.type === "blob" && entry.path && DOCUMENT_PATH.test(entry.path))
    .map((entry) => {
      const path = entry.path as string;
      const lower = path.toLowerCase();
      const matches = patterns.filter((pattern) => pattern.test(lower)).length;
      const exact = /good-endings|silo40-endings|context-window|follow-up-prompts|task-models/.test(lower) ? 3 : 0;
      const score = matches * 2 + exact + (/readme/i.test(path) ? 0.5 : 0) - path.split("/").length * 0.05;
      return { path, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_DOC_FILES);

  const chunks = await Promise.all(paths.map(async ({ path }) => {
    const url = `https://raw.githubusercontent.com/${repository}/HEAD/${path.split("/").map(encodeURIComponent).join("/")}`;
    try {
      const response = await fetch(url, { signal, cache: "no-store" });
      if (!response.ok) return [];
      const text = (await response.text()).slice(0, MAX_DOC_BYTES);
      if (!text.trim()) return [];
      return createReferenceChunks(`${repository}/${path}`, `${repository}/${path}`, text, {
        url: `https://github.com/${repository}/blob/HEAD/${path}`,
      });
    } catch {
      return [];
    }
  }));

  return chunks.flat().filter((chunk) => referenceContentQuality(chunk) > 0);
}

async function fetchDocsForQuestion(
  question: string,
  localChunks: ReferenceChunk[],
  candidates: ReferenceChunk[],
  signal: AbortSignal,
): Promise<ReferenceChunk[]> {
  const repositories = await repositoriesForQuestion(question, localChunks, candidates);
  if (repositories.length === 0) return [];
  const groups = await Promise.all(repositories.map((repository) => {
    try {
      return fetchRepositoryDocs(repository, question, signal);
    } catch {
      return [];
    }
  }));
  return groups.flat();
}

// Local chunks answer the question only when it is about the corpus itself.
// A question whose subject is an external entity absent from local evidence
// (Docker, Redis, Kubernetes, ...) can only match stray query words, so none of
// the local chunks carry an answer.
export function selectLocalEvidence(question: string, localChunks: ReferenceChunk[]): ReferenceChunk[] {
  return externalEntity(question, localChunks) ? [] : localChunks;
}

export function filterGenericRemoteChunks(
  question: string,
  localChunks: ReferenceChunk[],
  chunks: ReferenceChunk[],
): ReferenceChunk[] {
  const projects = mentionedProjects(question, localChunks);
  const external = externalEntity(question, localChunks);
  if (projects.length === 0 && !external) return [];
  const knownRepositories = new Set(projectRepositoriesFromLocal(question, localChunks).map((repo) => repo.toLowerCase()));
  // A multi-word product name is one repository key ("open-webui" ->
  // "openwebui"). Splitting it into "open" and "webui" let unrelated
  // *WebUI repos through; single-term entities still match by their token.
  const externalKeys = external
    ? [external.replace(/[^a-z0-9]/g, "")].filter((key) => key.length > 3)
    : [];
  const comparisonKeys = properTerms(latinTerms(question))
    .filter((term) => term.length > 3)
    .filter((term) => !projects.some((project) => project.toLowerCase().includes(term.toLowerCase())))
    .map((term) => term.toLowerCase().replace(/[^a-z0-9]/g, ""))
    .filter((term) => term.length > 3);
  const genericBudget = genericRemoteBudget(question);
  return chunks.filter((chunk) => {
    const repository = repoFromUrl(chunk.url).toLowerCase();
    if (!repository) return false;
    const normalizedRepository = repository.replace(/[^a-z0-9]/g, "");
    if (external) return externalKeys.some((key) => normalizedRepository.includes(key));
    if (knownRepositories.has(repository)) return true;
    return comparisonKeys.some((key) => normalizedRepository.includes(key));
  }).reduce<ReferenceChunk[]>((selected, chunk) => {
    if (selected.length >= genericBudget.total) return selected;
    const documentCount = selected.filter((item) => item.documentId === chunk.documentId).length;
    if (documentCount >= genericBudget.perDocument) return selected;
    selected.push(chunk);
    return selected;
  }, []);
}

export async function retrieveProactiveReferences(
  question: string,
  localChunks: ReferenceChunk[],
  signal: AbortSignal,
): Promise<ReferenceChunk[]> {
  if (!needsProactiveReferences(question, localChunks)) return [];
  const variants = buildProactiveQueries(question, localChunks);
  const groups = await Promise.all(variants.map(async (variant) => {
    try {
      return await retrieveRemoteReferences(variant, localChunks, signal);
    } catch {
      return [];
    }
  }));
  const candidates = groups.flat();
  const docs = await fetchDocsForQuestion(question, localChunks, candidates, signal);
  const knownRepositories = knownRepositoriesForProjects(question, localChunks);
  return selectProactiveChunks(question, localChunks, [...candidates, ...docs], knownRepositories);
}
