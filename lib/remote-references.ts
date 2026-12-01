import "server-only";

import { createHash } from "node:crypto";
import { Octokit } from "octokit";
import { loadReferenceSources } from "@/lib/references";
import { githubReferenceCache, type ReferenceCache } from "@/lib/reference-cache";
import {
  logRemoteReferenceEvent,
  recordRemoteReferenceAttempt,
  remoteReferenceErrorMessage,
} from "@/lib/remote-reference-status";
import { chunkMarkdownDocuments, rankWithLlamaIndex } from "@/lib/llamaindex-retrieval";
import { CONTEXT_BUDGET, truncateAtBoundary } from "@/lib/context-budget";
import { tokenize } from "@/lib/text";
import type { ReferenceChunk, ReferenceSource } from "@/lib/types";

const MAX_RESPONSE_BYTES = 2_000_000;
const MAX_API_RESPONSE_BYTES = 8_000_000;
const FETCH_TIMEOUT_MS = 20_000;
const MAX_SEARCH_QUERIES = 2;
const MAX_SEARCH_RESULTS_PER_QUERY = 5;
const MAX_DISCOVERED_REPOSITORIES = 3;
const MAX_LINKED_READMES = 3;
const MAX_REMOTE_SOURCES = 6;
const SEARCH_CACHE_TTL_MS = 24 * 60 * 60 * 1_000;
const DOCUMENT_CACHE_TTL_MS = 24 * 60 * 60 * 1_000;
const FRESH_CACHE_TTL_MS = 5 * 60 * 1_000;
const EMPTY_CACHE_TTL_MS = 10 * 60 * 1_000;
const FAILURE_CACHE_TTL_MS = 60 * 1_000;
const TEXT_EXTENSIONS = new Set([
  ".md", ".mdx", ".txt", ".rst", ".adoc", ".json", ".jsonc", ".yaml", ".yml", ".toml", ".xml",
  ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".go", ".rs", ".php", ".py", ".java", ".kt",
  ".c", ".h", ".cpp", ".hpp", ".cs", ".rb", ".sh", ".sql", ".css", ".scss", ".html", ".htm",
]);
const TEXT_FILES = new Set(["readme", "license", "changelog", "dockerfile", "makefile", "codeowners"]);
const GENERIC_QUERY_TOKENS = new Set([
  "项目", "作品", "资料", "文档", "内容", "介绍", "解释", "详情", "详细", "具体", "告诉", "讲讲",
  "哪里", "哪些", "哪个", "如何", "怎样", "为什么", "是否", "可以", "需要", "支持", "实现", "原理",
  "project", "projects", "details", "detail", "documentation", "docs", "about", "explain", "tell",
]);
const SEARCH_STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "between", "by", "can", "compare", "current", "difference",
  "do", "does", "for", "from", "github", "how", "in", "is", "it", "latest", "me", "my", "now", "of", "on",
  "official", "or", "please", "project", "repository", "that", "the", "their", "this", "to", "use", "using",
  "versus", "vs", "what", "when", "where", "which", "who", "why", "with", "you", "your",
]);
const COMPOUND_SEARCH_SUFFIXES = [
  "backend", "client", "contract", "core", "database", "deployer", "engine", "frontend", "gateway",
  "handler", "injector", "legacy", "manager", "portal", "proxy", "releaser", "server", "service", "sdk",
  "skin", "webui", "wiki",
];
const CONVERSION_STOP_WORDS = new Set([
  "http", "https", "www", "com", "org", "github", "raw", "readme", "docs", "doc", "license",
  "licence", "markdown", "html", "png", "svg", "jpg", "jpeg", "gif", "json", "yaml", "yml",
]);
const FOOTER_SECTION_HEADING = /^(?:learn more|read more|further reading|see also|related(?: links?)?|links?|resources?|references?|licen[cs]e|licensing|copyright|legal(?: notice)?|terms(?: of (?:use|service))?|privacy(?: policy)?|scope|boundar(?:y|ies)|out of scope|in scope|non-?goals?|contribut(?:ing|ors?)|code of conduct|security policy|acknowledg(?:e)?ments?|credits?|sponsors?|backers?)\b/i;

type RemoteDocument = {
  url: string;
  title: string;
  content: string;
  keywords: string;
};

type GitHubRepository = {
  fullName: string;
  description: string;
  fork: boolean;
  stars: number;
  topics: string[];
  language: string;
  pushedAt: string;
};

type GitHubLocation = {
  owner: string;
  repo: string;
  kind: "repository" | "blob" | "tree" | "issue";
  ref?: string;
  path: string;
};

type GitHubSearchKind = "repositories" | "code" | "issues";

type GitHubSearchPlan = {
  kind: GitHubSearchKind;
  queries: string[];
};

type GitHubTree = {
  tree?: Array<{ path?: string; type?: string }>;
};

function isPrivateHostname(hostname: string): boolean {
  if (hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local") || hostname.endsWith(".internal")) {
    return true;
  }
  if (hostname.includes(":")) return hostname === "::1" || /^f[cd]|^fe80:/i.test(hostname);
  const parts = hostname.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [first, second] = parts;
  return first === 0 || first === 10 || first === 127 || first >= 224 ||
    (first === 100 && second >= 64 && second <= 127) ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168);
}

function assertAllowedUrl(value: string, allowedHosts: Set<string>): URL {
  const url = new URL(value);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    (url.port && url.port !== "443") ||
    !allowedHosts.has(url.hostname) ||
    isPrivateHostname(url.hostname)
  ) {
    throw new Error("URL_NOT_ALLOWED");
  }
  return url;
}

async function readResponseText(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new Error("RESPONSE_TOO_LARGE");
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

function decodeHtmlEntities(text: string): string {
  const named: Record<string, string> = {
    amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…", mdash: "—", ndash: "–",
  };
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (entity, code: string) => {
    if (code.startsWith("#x")) return String.fromCodePoint(Number.parseInt(code.slice(2), 16));
    if (code.startsWith("#")) return String.fromCodePoint(Number.parseInt(code.slice(1), 10));
    return named[code.toLowerCase()] ?? entity;
  });
}

export function htmlToText(html: string): string {
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "";
  const body = html
    .replace(/<(script|style|noscript|svg|template)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(nav|footer|aside)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|section|article|header|footer|main|aside|h[1-6]|li|tr|pre|blockquote)>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<[^>]+>/g, " ");
  return decodeHtmlEntities(`${title}\n${body}`)
    .replace(/[\t\r\f\v ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function isTextPath(pathname: string): boolean {
  const filename = pathname.split("/").at(-1)?.toLowerCase() || "";
  return TEXT_EXTENSIONS.has(`.${filename.split(".").at(-1)}`) ||
    TEXT_FILES.has(filename) || TEXT_FILES.has(filename.split(".")[0]);
}

function parseGitHubUrl(value: string): GitHubLocation | null {
  const url = new URL(value);
  if (url.hostname !== "github.com") return null;
  const issue = url.pathname.match(/^\/([^/]+)\/([^/]+)\/issues\/(\d+)\/?$/);
  if (issue) {
    return {
      owner: decodeURIComponent(issue[1]),
      repo: decodeURIComponent(issue[2]),
      kind: "issue",
      path: issue[3],
    };
  }
  const match = url.pathname.match(/^\/([^/]+)\/([^/]+)(?:\/(blob|tree)\/([^/]+)(?:\/(.*))?)?\/?$/);
  if (!match) return null;
  return {
    owner: decodeURIComponent(match[1]),
    repo: decodeURIComponent(match[2]),
    kind: match[3] as GitHubLocation["kind"] || "repository",
    ref: match[4] ? decodeURIComponent(match[4]) : undefined,
    path: match[5] ? decodeURIComponent(match[5]) : "",
  };
}

function sourceHosts(sources: ReferenceSource[]): Set<string> {
  const hosts = new Set(sources.map((source) => new URL(source.url).hostname));
  if (hosts.has("github.com")) {
    hosts.add("api.github.com");
    hosts.add("raw.githubusercontent.com");
  }
  return hosts;
}

function requestHeaders(url: URL, githubToken?: string): HeadersInit {
  const headers: Record<string, string> = {
    "User-Agent": "SamuelPortal-Chat",
    Accept: url.hostname === "api.github.com" ? "application/vnd.github+json" : "*/*",
  };
  if (url.hostname === "api.github.com") headers["X-GitHub-Api-Version"] = "2022-11-28";
  if (githubToken && url.hostname === "api.github.com") headers.Authorization = `Bearer ${githubToken}`;
  return headers;
}

export function githubClient(signal: AbortSignal, fetcher: typeof fetch, githubToken?: string): Octokit {
  const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(FETCH_TIMEOUT_MS)]);
  return new Octokit({
    auth: githubToken,
    request: {
      fetch: (input: RequestInfo | URL, init?: RequestInit) => fetcher(input, { ...init, signal: requestSignal }),
    },
    throttle: {
      onRateLimit: () => false,
      onSecondaryRateLimit: () => false,
    },
  });
}

function decodeGitHubContent(value: { content?: string; encoding?: string }): string {
  if (typeof value.content !== "string") throw new Error("GITHUB_CONTENT_MISSING");
  return value.encoding === "none" ? value.content : Buffer.from(value.content, "base64").toString("utf8");
}

function linkedReadmePaths(content: string): string[] {
  return [...new Set([...content.matchAll(/\[[^\]]*]\((?:\.\/)?(README[^)\s]*\.md)(?:#[^)]*)?\)/gi)]
    .map((match) => match[1].replace(/^\.\//, ""))
    .filter((value) => /^README(?:[.-][A-Za-z0-9_-]+)?\.md$/i.test(value)))].slice(0, MAX_LINKED_READMES);
}

function readmeNeedsExpansion(content: string): boolean {
  const readable = content
    .replace(/<[^>]*>/g, " ")
    .replace(/\[[^\]]*]\([^)]*\)/g, " ")
    .replace(/!\[[^\]]*]\([^)]*\)/g, " ")
    .trim();
  return readable.length < 500;
}

function githubRefFromHtmlUrl(value?: string | null): string | undefined {
  const match = value?.match(/\/blob\/([^/]+)\//);
  return match ? decodeURIComponent(match[1]) : undefined;
}

async function fetchResponse(url: URL, allowedHosts: Set<string>, signal: AbortSignal, fetcher: typeof fetch, githubToken?: string): Promise<Response> {
  let current = assertAllowedUrl(url.toString(), allowedHosts);
  for (let redirects = 0; redirects <= 5; redirects += 1) {
    const response = await fetcher(current, {
      headers: requestHeaders(current, githubToken),
      redirect: "manual",
      signal: AbortSignal.any([signal, AbortSignal.timeout(FETCH_TIMEOUT_MS)]),
    });
    if (response.status < 300 || response.status >= 400) return response;
    const location = response.headers.get("location");
    if (!location) return response;
    const next = new URL(location, current);
    if (next.hostname !== current.hostname) throw new Error("REDIRECT_NOT_ALLOWED");
    current = assertAllowedUrl(next.toString(), allowedHosts);
  }
  throw new Error("TOO_MANY_REDIRECTS");
}

async function fetchText(url: URL, allowedHosts: Set<string>, signal: AbortSignal, fetcher: typeof fetch, githubToken?: string): Promise<string> {
  const response = await fetchResponse(url, allowedHosts, signal, fetcher, githubToken);
  if (!response.ok) throw new Error(`FETCH_FAILED_${response.status}`);
  const contentType = response.headers.get("content-type")?.toLowerCase() || "";
  const pathname = url.pathname.toLowerCase();
  if (!isTextPath(pathname) && !contentType.includes("text/") && !contentType.includes("json") && !contentType.includes("xml")) {
    throw new Error("UNSUPPORTED_CONTENT_TYPE");
  }
  const text = await readResponseText(response, MAX_RESPONSE_BYTES);
  return contentType.includes("html") || /^\s*(?:<!doctype html|<html\b)/i.test(text) ? htmlToText(text) : text;
}

async function fetchApiJson(url: URL, allowedHosts: Set<string>, signal: AbortSignal, fetcher: typeof fetch, githubToken?: string): Promise<unknown> {
  const response = await fetchResponse(url, allowedHosts, signal, fetcher, githubToken);
  if (!response.ok) throw new Error(`FETCH_FAILED_${response.status}`);
  return JSON.parse(await readResponseText(response, MAX_API_RESPONSE_BYTES)) as unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isFreshQuery(query: string): boolean {
  return /最新|近期|现在|目前|实时|latest|current|right now|news|release/i.test(query);
}

function isComparisonQuery(query: string): boolean {
  return /\b(?:vs\.?|versus|compare|comparison|difference)\b|区别|对比|相比/i.test(query);
}

// A definition question ("what is X") is answered by the subject's own
// overview. Relationship and comparison questions need deeper material, so
// they stay on the full candidate set.
const IDENTITY_QUERY = /什么是|是什么|做什么的|干什么的|项目详情|what is|what's|what does .{1,40} do/i;
const RELATIONSHIP_QUERY = /关系|区别|对比|相比|比较|relative|relationship|difference|compare|\bvs\.?\b/i;
const CJK_TEXT = /[\u3400-\u9fff]/;

function isIdentityQuery(query: string): boolean {
  return IDENTITY_QUERY.test(query) && !RELATIONSHIP_QUERY.test(query);
}

export function identitySubject(query: string): string {
  // Comparison and relationship questions legitimately span several projects;
  // there is no single subject to scope their sources to.
  if (isComparisonQuery(query) || RELATIONSHIP_QUERY.test(query)) return "";
  const terms = (query.match(/[A-Za-z][A-Za-z0-9]*(?:[-_][A-Za-z0-9]+)*/g) || [])
    .filter((term) => term.length > 1 && !SEARCH_STOP_WORDS.has(term.toLowerCase()));
  const proper = terms.filter((term) => /[-_]/.test(term) || /[a-z][A-Z]/.test(term) || /^[A-Z]/.test(term));
  // An English question with no proper name ("what is this portal") has no
  // project subject; do not scope its sources to an ordinary word.
  const candidate = proper[0] || (CJK_TEXT.test(query) ? terms[0] || "" : "");
  return candidate.toLowerCase();
}

// Repository root and root README describe what a project is; a knowledge tree
// or a nested manifest describes how it works. Definition questions use only
// the overview so the whole ADR tree does not enter the context.
function isOverviewSource(source: ReferenceSource): boolean {
  return isOverviewChunk({ url: source.url });
}

export function isOverviewChunk(chunk: Pick<ReferenceChunk, "url">): boolean {
  if (!chunk.url) return false;
  const location = parseGitHubUrl(chunk.url);
  if (!location) return false;
  if (location.kind === "repository") return true;
  if (location.kind !== "blob") return false;
  const parts = location.path.split("/").filter(Boolean);
  return parts.length === 1 && /^readme(?:\.[a-z0-9]+)?$/i.test(parts[0]);
}

// Keep one overview per repository; the repository root is preferred over a
// README blob because it also expands linked README translations.
function focusOverviewSources(sources: ReferenceSource[]): ReferenceSource[] {
  const overview = sources.filter(isOverviewSource);
  if (overview.length === 0) return sources;
  const byRepository = new Map<string, ReferenceSource>();
  for (const source of overview) {
    const location = parseGitHubUrl(source.url);
    const key = location ? `${location.owner}/${location.repo}`.toLowerCase() : source.url;
    const current = byRepository.get(key);
    if (!current || (location?.kind === "repository" && parseGitHubUrl(current.url)?.kind !== "repository")) {
      byRepository.set(key, source);
    }
  }
  return [...byRepository.values()];
}

function isFooterHeading(value: string): boolean {
  const heading = value
    .replace(/^#{1,6}\s*/, "")
    .replace(/^[-*+]\s*/, "")
    .replace(/[:：]\s*$/, "")
    .trim();
  return heading.length > 0 && FOOTER_SECTION_HEADING.test(heading);
}

function readableContentLength(value: string): number {
  const readable = value
    .replace(/data:image\/[^;\s]+;base64,[A-Za-z0-9+/=\s]+/gi, " ")
    .replace(/!?\[[^\]]*]\([^)]*\)/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/\b[A-Za-z0-9+/=]{80,}\b/g, " ")
    .replace(/[`*_>#|[\]()-]/g, " ");
  return readable.replace(/^#{1,6}\s+[^\n]*$/gm, "").replace(/\s/g, "").length;
}

export function isReferenceBoilerplate(chunk: ReferenceChunk): boolean {
  if (isFooterHeading(chunk.locator)) return true;
  const lines = chunk.content.split("\n").map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) return true;
  if (isFooterHeading(lines[0])) return true;

  const headings = lines.map((line) => line.replace(/^#{1,6}\s*/, "").trim());
  const footerHeadings = headings.filter(isFooterHeading).length;
  if (footerHeadings > 0 && footerHeadings * 2 >= headings.length) return true;

  const linkLines = lines.filter((line) =>
    /^[-*+]?\s*(?:!?\[[^\]]*\]\([^)]*\)\s*)+$/.test(line) ||
    /^[-*+]?\s*https?:\/\/\S+$/.test(line),
  ).length;
  if (linkLines >= 2 && linkLines * 5 >= lines.length * 4) return true;

  const hasBadge = lines.some((line) => /!\[[^\]]*]\([^)]*\)/.test(line));
  const nonHeadingLines = lines.filter((line) => !/^#{1,6}\s/.test(line));
  const nonMediaLines = nonHeadingLines.filter((line) => !/!\[[^\]]*]\([^)]*\)/.test(line));
  if (hasBadge && nonMediaLines.length <= 1 && nonMediaLines.every((line) => line.length <= 80)) return true;
  if (hasBadge && nonMediaLines.length <= 3 &&
    nonMediaLines.some((line) => /\bEnglish\b|简体中文|繁體中文|日本語|한국어/i.test(line)) &&
    nonMediaLines.every((line) => line.length <= 80)) return true;

  return readableContentLength(chunk.content) < 120 &&
    lines.some((line) => (line.match(/\s\|\s/g) || []).length >= 2);
}

export function hasSubstantiveReferenceBody(chunk: ReferenceChunk): boolean {
  return !isReferenceBoilerplate(chunk) && readableContentLength(chunk.content) >= 12;
}

function latinSearchTerms(query: string): Array<{ value: string; named: boolean }> {
  const latinTerms = (query.match(/[A-Za-z][A-Za-z0-9]*(?:[-_][A-Za-z0-9]+)*/g) || [])
    .map((term) => ({ value: term.toLowerCase(), named: /[-_]/.test(term) || /[a-z][A-Z]/.test(term) }))
    .filter(({ value }) => value.length > 1 && !SEARCH_STOP_WORDS.has(value));
  return latinTerms.filter((term, index) => latinTerms.findIndex(({ value }) => value === term.value) === index);
}

function latinSearchableTerms(text: string): string[] {
  return (text.match(/[A-Za-z][A-Za-z0-9]*(?:[-_][A-Za-z0-9]+)*/g) || [])
    .map((term) => term.toLowerCase())
    .filter((term) => term.length > 2 && !SEARCH_STOP_WORDS.has(term) && !CONVERSION_STOP_WORDS.has(term))
    .filter((term, index, terms) => terms.indexOf(term) === index);
}

function convertedSearchTerms(query: string, localChunks: ReferenceChunk[]): string[] {
  const queryTokens = new Set(tokenize(query).filter((token) => !GENERIC_QUERY_TOKENS.has(token)));
  if (queryTokens.size === 0 || localChunks.length === 0) return [];
  const scored = localChunks
    .map((chunk, index) => {
      const chunkTokens = new Set(chunk.tokens);
      return {
        chunk,
        index,
        matches: [...queryTokens].filter((token) => chunkTokens.has(token)).length,
      };
    })
    .filter(({ matches }) => matches > 0)
    .sort((left, right) => right.matches - left.matches || left.index - right.index);
  if (scored.length === 0) return [];

  const identityTerms = latinSearchableTerms(`${scored[0].chunk.title} ${scored[0].chunk.locator}`);
  if (identityTerms.length > 0) return identityTerms.slice(0, MAX_SEARCH_QUERIES);

  const terms: string[] = [];
  for (const { chunk } of scored) {
    for (const term of latinSearchableTerms(chunk.content)) {
      if (terms.includes(term)) continue;
      terms.push(term);
      if (terms.length >= MAX_SEARCH_QUERIES) return terms;
    }
  }
  return terms;
}

export function comparisonSubjects(query: string): string[] {
  if (!isComparisonQuery(query)) return [];
  return latinSearchTerms(query)
    .sort((a, b) => Number(b.named) - Number(a.named))
    .map(({ value }) => value);
}

export function buildGitHubSearchQueries(query: string, localChunks: ReferenceChunk[] = []): string[] {
  const uniqueTerms = latinSearchTerms(query);
  const comparison = isComparisonQuery(query);
  const queries: string[] = [];
  const addTerm = (term: string) => {
    if (queries.length >= MAX_SEARCH_QUERIES) return;
    const variants = new Set<string>();
    variants.add(term);
    if (/[-_]/.test(term)) {
      variants.add(term.replace(/[-_]/g, ""));
    } else {
      const suffix = COMPOUND_SEARCH_SUFFIXES.find((candidate) =>
        term.length - candidate.length >= 4 && term.endsWith(candidate));
      if (suffix) variants.add(`${term.slice(0, -suffix.length)}-${suffix}`);
    }
    const value = `${[...variants].map((variant) => `"${variant.replace(/["\\]/g, "")}"`).join(" OR ")} in:name,description,readme`;
    if (!queries.includes(value)) queries.push(value);
  };

  if (uniqueTerms.length > 0) {
    if (comparison) {
      const ranked = [...uniqueTerms].sort((a, b) => Number(b.named) - Number(a.named));
      for (const term of ranked) {
        addTerm(term.value);
        if (queries.length >= MAX_SEARCH_QUERIES) break;
      }
    } else {
      const named = uniqueTerms.find((term) => term.named);
      if (named) addTerm(named.value);
      else queries.push(`${uniqueTerms.slice(0, 3).map(({ value }) => `"${value}"`).join(" ")} in:name,description,readme`);
    }
  }

  if (queries.length === 0) {
    for (const term of convertedSearchTerms(query, localChunks)) {
      addTerm(term);
      if (queries.length >= MAX_SEARCH_QUERIES) break;
    }
  }
  if (queries.length === 0) {
    const terms = [...new Set(tokenize(query))]
      .filter((token) => token.length > 1 && !GENERIC_QUERY_TOKENS.has(token))
      .slice(0, 3);
    if (terms.length > 0) queries.push(`${terms.map((term) => `"${term}"`).join(" ")} in:name,description,readme`);
  }
  return queries.slice(0, MAX_SEARCH_QUERIES);
}

export function buildGitHubSearchPlans(query: string, localChunks: ReferenceChunk[] = []): GitHubSearchPlan[] {
  const plans: GitHubSearchPlan[] = [];
  const repositoryQueries = buildGitHubSearchQueries(query, localChunks);
  if (repositoryQueries.length > 0) plans.push({ kind: "repositories", queries: repositoryQueries });

  const latinTerms = latinSearchTerms(query).map(({ value }) => value);
  const translatedTerms = convertedSearchTerms(query, localChunks);
  const primaryTerms = [...new Set([...latinTerms, ...translatedTerms])];
  const rawTerms = [...new Set(tokenize(query))].filter((token) => !GENERIC_QUERY_TOKENS.has(token));
  const searchTerms = primaryTerms.length > 0 ? primaryTerms : rawTerms;

  if (searchTerms.length > 0) {
    const phrase = searchTerms.slice(0, 3).map((term) => `"${term}"`).join(" ");
    plans.push({ kind: "code", queries: [phrase] });
    plans.push({ kind: "issues", queries: [phrase] });
  }
  const alternateTerms = rawTerms.filter((term) => !searchTerms.includes(term) && term.length > 1).slice(0, 3);
  if (alternateTerms.length > 0) {
    plans.push({
      kind: "repositories",
      queries: [`${alternateTerms.map((term) => `"${term}"`).join(" ")} in:name,description,readme`],
    });
  }
  return plans;
}

function parseGitHubRepositories(value: unknown): GitHubRepository[] {
  if (!isRecord(value) || !Array.isArray(value.items)) return [];
  return value.items.flatMap((item) => {
    if (!isRecord(item)) return [];
    const fullName = typeof item.full_name === "string" ? item.full_name : "";
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(fullName) || item.disabled === true) return [];
    return [{
      fullName,
      description: typeof item.description === "string" ? item.description : "",
      fork: item.fork === true,
      stars: typeof item.stargazers_count === "number" ? item.stargazers_count : 0,
      topics: Array.isArray(item.topics) ? item.topics.filter((topic): topic is string => typeof topic === "string") : [],
      language: typeof item.language === "string" ? item.language : "",
      pushedAt: typeof item.pushed_at === "string" ? item.pushed_at : "",
    }];
  });
}

function selectDiscoveredRepositories(groups: GitHubRepository[][]): GitHubRepository[] {
  const rankedGroups = groups.map((group) => {
    const unique = new Map<string, GitHubRepository>();
    for (const repository of group) if (!unique.has(repository.fullName)) unique.set(repository.fullName, repository);
    const ranked = [...unique.values()];
    return [...ranked.filter((repository) => !repository.fork), ...ranked.filter((repository) => repository.fork)];
  });
  const selected: GitHubRepository[] = [];
  const seen = new Set<string>();
  const maxRanks = Math.max(0, ...rankedGroups.map((group) => group.length));
  for (let rank = 0; rank < maxRanks && selected.length < MAX_DISCOVERED_REPOSITORIES; rank += 1) {
    for (const group of rankedGroups) {
      const repository = group[rank];
      if (!repository || seen.has(repository.fullName)) continue;
      seen.add(repository.fullName);
      selected.push(repository);
      if (selected.length >= MAX_DISCOVERED_REPOSITORIES) break;
    }
  }
  return selected;
}

function repositorySource(repository: GitHubRepository): ReferenceSource {
  const title = repository.description ? `${repository.fullName}: ${repository.description}` : repository.fullName;
  const context = [repository.description, repository.topics.join(" "), repository.language, `Stars: ${repository.stars}`, `Last pushed: ${repository.pushedAt}`]
    .filter(Boolean)
    .join("\n");
  return {
    url: `https://github.com/${repository.fullName}`,
    title,
    context,
    documentId: "github-search",
    tokens: tokenize(`${repository.fullName}\n${context}`),
  };
}

function waitForSignal<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new DOMException("Aborted", "AbortError"));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      signal.removeEventListener("abort", onAbort);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

function rawGitHubUrl(location: GitHubLocation, path = location.path): string {
  return `https://raw.githubusercontent.com/${location.owner}/${location.repo}/${location.ref}/${path.split("/").map(encodeURIComponent).join("/")}`;
}

async function fetchGitHubDocuments(
  source: ReferenceSource,
  location: GitHubLocation,
  allowedHosts: Set<string>,
  signal: AbortSignal,
  fetcher: typeof fetch,
  githubToken?: string,
): Promise<RemoteDocument[]> {
  const document = (url: string, title: string, content: string): RemoteDocument => ({
    url,
    title,
    content,
    keywords: `${source.title}\n${source.context}`,
  });

  if (location.kind === "issue") {
    const octokit = githubClient(signal, fetcher, githubToken);
    const issue = await octokit.request("GET /repos/{owner}/{repo}/issues/{issue_number}", {
      owner: location.owner,
      repo: location.repo,
      issue_number: Number(location.path),
    });
    const title = `${location.owner}/${location.repo} issue #${location.path}: ${issue.data.title || ""}`;
    const content = [issue.data.title, issue.data.body].filter(Boolean).join("\n\n");
    return [document(issue.data.html_url || source.url, title, content)];
  }

  if (location.kind === "blob") {
    const url = new URL(rawGitHubUrl(location));
    const content = await fetchText(url, allowedHosts, signal, fetcher, githubToken);
    const documents = [document(url.toString(), `${location.repo}/${location.path}`, content)];
    if (/^README(?:[.-][A-Za-z0-9_-]+)?\.md$/i.test(location.path) && readmeNeedsExpansion(content) && location.ref) {
      const octokit = githubClient(signal, fetcher, githubToken);
      const directory = location.path.split("/").slice(0, -1).join("/");
      for (const readmePath of linkedReadmePaths(content)) {
        const path = directory ? `${directory}/${readmePath}` : readmePath;
        try {
          const linked = await octokit.request("GET /repos/{owner}/{repo}/contents/{path}", {
            owner: location.owner,
            repo: location.repo,
            path,
            ref: location.ref,
          });
          if (Array.isArray(linked.data) || !("content" in linked.data)) continue;
          documents.push(document(
            `https://github.com/${location.owner}/${location.repo}/blob/${location.ref}/${path}`,
            `${location.repo}/${path}`,
            decodeGitHubContent(linked.data),
          ));
        } catch {
          continue;
        }
      }
    }
    return documents;
  }

  const repositoryUrl = `https://api.github.com/repos/${encodeURIComponent(location.owner)}/${encodeURIComponent(location.repo)}`;
  if (location.kind === "repository") {
    const octokit = githubClient(signal, fetcher, githubToken);
    const readme = await octokit.request("GET /repos/{owner}/{repo}/readme", {
      owner: location.owner,
      repo: location.repo,
    });
    const content = decodeGitHubContent(readme.data);
    const documents = [document(source.url, `${location.owner}/${location.repo} README`, content)];
    if (readmeNeedsExpansion(content)) {
      const ref = githubRefFromHtmlUrl(readme.data.html_url);
      for (const readmePath of linkedReadmePaths(content)) {
        try {
          const linked = await octokit.request("GET /repos/{owner}/{repo}/contents/{path}", {
            owner: location.owner,
            repo: location.repo,
            path: readmePath,
            ...(ref ? { ref } : {}),
          });
          if (Array.isArray(linked.data) || !("content" in linked.data)) continue;
          documents.push(document(
            `https://github.com/${location.owner}/${location.repo}/blob/${ref || "HEAD"}/${readmePath}`,
            `${location.owner}/${location.repo} ${readmePath}`,
            decodeGitHubContent(linked.data),
          ));
        } catch {
          continue;
        }
      }
    }
    return documents;
  }

  const apiUrl = new URL(`${repositoryUrl}/git/trees/${encodeURIComponent(location.ref || "")}`);
  apiUrl.searchParams.set("recursive", "1");
  const data = await fetchApiJson(apiUrl, allowedHosts, signal, fetcher, githubToken) as GitHubTree;
  const prefix = location.path ? `${location.path.replace(/\/$/, "")}/` : "";
  const paths = (data.tree || [])
    .map((entry) => entry.path || "")
    .filter((path) => path.startsWith(prefix) && isTextPath(path));
  return Promise.all(paths.map(async (path) => {
    const url = new URL(rawGitHubUrl(location, path));
    return document(url.toString(), `${location.repo}/${path}`, await fetchText(url, allowedHosts, signal, fetcher, githubToken));
  }));
}

export function needsRemoteReferences(query: string, chunks: ReferenceChunk[]): boolean {
  if (isFreshQuery(query) || isComparisonQuery(query)) return true;
  if (/什么是|是什么|介绍|项目详情|what is|about this project/i.test(query) && chunks.some((chunk) => /https:\/\/github\.com\//i.test(chunk.content))) {
    return true;
  }
  const queryTokens = [...new Set(tokenize(query))].filter((token) => !GENERIC_QUERY_TOKENS.has(token));
  if (queryTokens.length === 0) return false;
  const evidenceTokens = new Set(chunks.flatMap((chunk) => tokenize(`${chunk.title} ${chunk.locator} ${chunk.content}`)));
  const coverage = queryTokens.filter((token) => evidenceTokens.has(token)).length / queryTokens.length;
  return chunks.length === 0 || coverage < 0.8;
}

function sourceMatchesSubject(source: ReferenceSource, subject: string): boolean {
  const normalized = subject.replace(/[^a-z0-9]/g, "");
  if (!normalized) return false;
  const identity = `${source.url} ${source.title}`.toLowerCase().replace(/[^a-z0-9]/g, "");
  return identity.includes(normalized);
}

export function selectReferenceSources(query: string, sources: ReferenceSource[], localChunks: ReferenceChunk[] = []): ReferenceSource[] {
  const queryTokens = new Set(tokenize(query).filter((token) => !GENERIC_QUERY_TOKENS.has(token)));
  const anchors = new Set(localChunks.flatMap((chunk) => tokenize(`${chunk.locator} ${chunk.content}`)).filter((token) => !GENERIC_QUERY_TOKENS.has(token)));
  const subjects = comparisonSubjects(query);
  const ranked = sources
    .filter((source) => {
      if (/github\.com\/SamuelCheston\/SamuelPortal-Chat\/(?:blob|tree)\/.*content\/references/i.test(source.url)) return false;
      const url = new URL(source.url);
      return url.hostname !== "github.com" || Boolean(parseGitHubUrl(source.url));
    })
    .map((source) => {
      const sourceTokens = new Set(source.tokens);
      const queryMatches = [...queryTokens].filter((token) => sourceTokens.has(token)).length;
      const anchorMatches = [...anchors].filter((token) => sourceTokens.has(token)).length;
      return {
        source,
        queryMatches,
        anchorMatches,
        subjects: subjects.filter((subject) => sourceMatchesSubject(source, subject)),
      };
    })
    .filter(({ queryMatches }) => queryMatches > 0)
    .sort((a, b) => b.queryMatches - a.queryMatches || b.anchorMatches - a.anchorMatches);

  if (subjects.length < 2) return ranked.map(({ source }) => source);

  const selected: typeof ranked = [];
  for (const subject of subjects) {
    const match = ranked.find((candidate) => candidate.subjects.includes(subject));
    if (match && !selected.includes(match)) selected.push(match);
  }
  for (const candidate of ranked) {
    if (!selected.includes(candidate)) selected.push(candidate);
  }
  return selected.map(({ source }) => source);
}

const searchRequests = new Map<string, Promise<ReferenceSource[]>>();
const documentRequests = new Map<string, Promise<ReferenceChunk[]>>();

function codeSearchSource(item: Record<string, unknown>): ReferenceSource | null {
  const htmlUrl = typeof item.html_url === "string" ? item.html_url : "";
  const location = htmlUrl ? parseGitHubUrl(htmlUrl) : null;
  if (!location || location.kind !== "blob") return null;
  const repository = isRecord(item.repository) && typeof item.repository.full_name === "string"
    ? item.repository.full_name
    : `${location.owner}/${location.repo}`;
  const title = `${repository}/${location.path}`;
  const context = `GitHub code search result\n${title}`;
  return {
    url: htmlUrl,
    title,
    context,
    documentId: "github-code",
    tokens: tokenize(`${title} ${context}`),
  };
}

function issueSearchSource(item: Record<string, unknown>): ReferenceSource | null {
  const htmlUrl = typeof item.html_url === "string" ? item.html_url : "";
  const location = htmlUrl ? parseGitHubUrl(htmlUrl) : null;
  if (!location || location.kind !== "issue") return null;
  const title = `${location.owner}/${location.repo} issue #${location.path}: ${typeof item.title === "string" ? item.title : ""}`;
  const context = typeof item.body === "string" ? item.body : "";
  return {
    url: htmlUrl,
    title,
    context,
    documentId: "github-issues",
    tokens: tokenize(`${title} ${context}`),
  };
}

function parseSearchSources(kind: Exclude<GitHubSearchKind, "repositories">, value: unknown): ReferenceSource[] {
  if (!isRecord(value) || !Array.isArray(value.items)) return [];
  const sources: ReferenceSource[] = [];
  for (const item of value.items) {
    if (!isRecord(item)) continue;
    const source = kind === "code" ? codeSearchSource(item) : issueSearchSource(item);
    if (source) sources.push(source);
  }
  return sources;
}

async function searchGitHub(options: {
  plan: GitHubSearchPlan;
  fresh: boolean;
  signal: AbortSignal;
  fetcher: typeof fetch;
  githubToken?: string;
  cache: ReferenceCache | null;
  onFailure?: (error: unknown) => void;
}): Promise<ReferenceSource[]> {
  const { plan, fresh, signal, fetcher, githubToken, cache, onFailure } = options;
  const { queries } = plan;
  const key = `github-${plan.kind}:v4:${fresh ? "fresh" : "stable"}:${queries.join("\n")}`;
  const existing = searchRequests.get(key);
  if (existing) return waitForSignal(existing, signal);

  const pending = (async () => {
    const cached = await cache?.get<unknown>(key);
    if (Array.isArray(cached)) return cached as ReferenceSource[];

    const octokit = githubClient(signal, fetcher, githubToken);
    let successfulQueries = 0;
    const repositoryGroups: GitHubRepository[][] = [];
    const directSources: ReferenceSource[] = [];
    for (const query of queries) {
      try {
        let data: unknown;
        if (plan.kind === "repositories") {
          ({ data } = await octokit.request("GET /search/repositories", { q: query, per_page: MAX_SEARCH_RESULTS_PER_QUERY }));
          repositoryGroups.push(parseGitHubRepositories(data));
        } else if (plan.kind === "code") {
          ({ data } = await octokit.request("GET /search/code", { q: query, per_page: MAX_SEARCH_RESULTS_PER_QUERY }));
          directSources.push(...parseSearchSources("code", data));
        } else {
          ({ data } = await octokit.request("GET /search/issues", { q: query, per_page: MAX_SEARCH_RESULTS_PER_QUERY }));
          directSources.push(...parseSearchSources("issues", data));
        }
        successfulQueries += 1;
      } catch (error) {
        onFailure?.(error);
      }
    }
    if (successfulQueries === 0) {
      await cache?.set(key, [], FAILURE_CACHE_TTL_MS);
      return [];
    }

    const sources = plan.kind === "repositories"
      ? selectDiscoveredRepositories(repositoryGroups).map(repositorySource)
      : directSources;
    const ttlMs = successfulQueries < queries.length
      ? FRESH_CACHE_TTL_MS
      : sources.length > 0 ? (fresh ? FRESH_CACHE_TTL_MS : SEARCH_CACHE_TTL_MS) : EMPTY_CACHE_TTL_MS;
    await cache?.set(key, sources, ttlMs);
    return sources;
  })();

  searchRequests.set(key, pending);
  const clear = () => searchRequests.delete(key);
  void pending.then(clear, clear);
  return waitForSignal(pending, signal);
}

async function rankRemoteChunks(query: string, chunks: ReferenceChunk[]): Promise<ReferenceChunk[]> {
  return rankWithLlamaIndex(query, chunks);
}

function sourceHostname(source: ReferenceSource): string {
  try {
    return new URL(source.url).hostname;
  } catch {
    return "invalid";
  }
}

export async function retrieveRemoteReferences(
  query: string,
  localChunks: ReferenceChunk[],
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
  cache: ReferenceCache | null = githubReferenceCache,
): Promise<ReferenceChunk[]> {
  if (!needsRemoteReferences(query, localChunks)) return [];
  if (signal.aborted) throw new DOMException("Aborted", "AbortError");

  let failures = 0;
  let discardedChunks = 0;
  let lastError: unknown;
  const noteFailure = (phase: string, error: unknown, fields: Record<string, unknown> = {}) => {
    failures += 1;
    if (lastError === undefined) lastError = error;
    logRemoteReferenceEvent(`${phase}_failed`, { ...fields, error: remoteReferenceErrorMessage(error) });
  };

  const sources = await loadReferenceSources();
  const subject = identitySubject(query);
  const identity = isIdentityQuery(query);
  const selectedAll = selectReferenceSources(query, sources, localChunks);
  // Scope every single-subject question to that subject's curated sources so a
  // detail question does not drag in sibling projects. Definition questions
  // narrow further to the overview; detail questions keep the subject's deep
  // sources because implementation evidence lives there.
  const subjectSources = subject ? selectedAll.filter((source) => sourceMatchesSubject(source, subject)) : [];
  const selectedPool = subjectSources.length > 0
    ? identity ? focusOverviewSources(subjectSources) : subjectSources
    : selectedAll;
  const selected = selectedPool.slice(0, MAX_REMOTE_SOURCES);
  const scopeDiscovered = subjectSources.length > 0 || identity;
  const fresh = isFreshQuery(query);
  const githubToken = process.env.GITHUB_TOKEN?.trim() || undefined;
  // When the curated whitelist already covers the subject, discovering sibling
  // repositories only adds noise.
  const plans = subjectSources.length > 0 ? [] : buildGitHubSearchPlans(query, localChunks);

  const fetchSources = async (targets: ReferenceSource[]): Promise<ReferenceChunk[]> => {
    const groups = await Promise.all(targets.map(async (source) => {
      // v5: documents are now capped at assembly time, so cached chunks from
      // the uncapped version must not be reused.
      const key = `github-document:v5:${source.url}`;
      const existing = documentRequests.get(key);
      if (existing) {
        try {
          return await waitForSignal(existing, signal);
        } catch (error) {
          if (signal.aborted) throw error;
          noteFailure("document", error, { host: sourceHostname(source) });
          return [];
        }
      }

      const pending = (async () => {
        const cached = await cache?.get<unknown>(key, fresh ? FRESH_CACHE_TTL_MS : Number.POSITIVE_INFINITY);
        if (Array.isArray(cached)) return cached as ReferenceChunk[];
        const allowedHosts = sourceHosts([source]);
        const networkSignal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
        const location = parseGitHubUrl(source.url);
        let documents: RemoteDocument[];
        if (location) {
          documents = await fetchGitHubDocuments(source, location, allowedHosts, networkSignal, fetcher, githubToken);
        } else {
          const url = assertAllowedUrl(source.url, allowedHosts);
          documents = [{
            url: url.toString(),
            title: source.title,
            content: await fetchText(url, allowedHosts, networkSignal, fetcher),
            keywords: source.context,
          }];
        }
        const parsed = await chunkMarkdownDocuments(documents.map((document) => ({
          id: `web-${createHash("sha256").update(document.url).digest("hex").slice(0, 16)}`,
          title: document.title,
          url: document.url,
          // A single upstream document is capped here, at assembly time, so one
          // long page cannot dominate the round. The cut follows paragraph or
          // sentence boundaries; body filtering below is unchanged.
          content: truncateAtBoundary(document.content, CONTEXT_BUDGET.remoteDocumentChars).text,
          keywords: document.keywords,
        })));
        const chunks = parsed.filter(hasSubstantiveReferenceBody);
        discardedChunks += parsed.length - chunks.length;
        await cache?.set(key, chunks, chunks.length > 0 ? DOCUMENT_CACHE_TTL_MS : EMPTY_CACHE_TTL_MS);
        return chunks;
      })();

      documentRequests.set(key, pending);
      const clear = () => documentRequests.delete(key);
      void pending.then(clear, clear);
      try {
        return await waitForSignal(pending, signal);
      } catch (error) {
        if (signal.aborted) throw error;
        noteFailure("document", error, { host: sourceHostname(source) });
        return [];
      }
    }));

    const merged = new Map<string, ReferenceChunk>();
    for (const group of groups) {
      for (const chunk of group) if (!merged.has(chunk.id)) merged.set(chunk.id, chunk);
    }
    return [...merged.values()];
  };

  const discoveredUrls = new Set<string>();
  let discovered = 0;
  let discoveredChunks: ReferenceChunk[] = [];
  let searches = 0;
  for (const plan of plans) {
    if (plan.queries.length === 0) continue;
    if (plan.kind === "code" && !githubToken) continue;

    searches += 1;
    let roundSources: ReferenceSource[];
    try {
      roundSources = await searchGitHub({
        plan,
        fresh,
        signal,
        fetcher,
        githubToken,
        cache,
        onFailure: (error) => noteFailure("search", error, { kind: plan.kind, queryCount: plan.queries.length }),
      });
    } catch (error) {
      if (signal.aborted) throw error;
      noteFailure("search", error, { kind: plan.kind, queryCount: plan.queries.length });
      continue;
    }

    roundSources = roundSources.filter((source) => !discoveredUrls.has(source.url));
    if (subject && scopeDiscovered) {
      roundSources = roundSources.filter((source) => sourceMatchesSubject(source, subject));
    }
    for (const source of roundSources) discoveredUrls.add(source.url);
    discovered += roundSources.length;
    if (roundSources.length === 0) continue;

    const roundChunks = await fetchSources(roundSources);
    if (roundChunks.length > 0) {
      discoveredChunks = roundChunks;
      break;
    }
  }

  const whitelistChunks = await fetchSources(selected.filter((source) => !discoveredUrls.has(source.url)));
  const mergedChunks = new Map<string, ReferenceChunk>();
  for (const chunk of [...discoveredChunks, ...whitelistChunks]) {
    if (!mergedChunks.has(chunk.id)) mergedChunks.set(chunk.id, chunk);
  }
  const ranked = await rankRemoteChunks(query, [...mergedChunks.values()]);
  const contentChars = ranked.reduce((total, chunk) => total + chunk.content.length, 0);
  recordRemoteReferenceAttempt({
    chunks: ranked.length,
    failures,
    lastError,
    filtered: discardedChunks,
    searches,
    contentChars,
  });
  if (failures > 0) {
    logRemoteReferenceEvent("retrieval_degraded", {
      chunks: ranked.length,
      failures,
      sources: selected.length + discovered,
      discovered,
      filtered: discardedChunks,
      rounds: searches,
      contentChars,
    });
  } else {
    logRemoteReferenceEvent("retrieval_completed", {
      chunks: ranked.length,
      sources: selected.length + discovered,
      discovered,
      filtered: discardedChunks,
      rounds: searches,
      contentChars,
    }, "info");
  }
  return ranked;
}
