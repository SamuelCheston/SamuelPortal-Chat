#!/usr/bin/env node
/**
 * 从 content/config/projects.json 拉取各仓库的仓库事实，按「项目 × 主题」生成英文资料分片。
 *
 * 主题：readme、docs、build、license、api。
 * 输出：content/references/generated/<project>.<topic>.md
 * 状态：content/references/generated/.sync-state.json
 *
 * 规则：
 * - 单仓失败隔离，失败项在输出里列出，不覆盖旧分片；
 * - 主题无内容记为 missing，不以同类项目推测；
 * - 不写 content/references 根目录，不覆盖人工英文正本（*.en.md）；
 * - 中文分片可由人工译文 <project>.<topic>.en.md 转为 canonical，中文原文保留并标 superseded；
 * - 译文存在时不再重复拉取该主题，避免覆盖人工正本。
 */
import { access, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CONFIG_PATH = path.resolve(process.env.REFERENCE_SYNC_CONFIG || path.join(ROOT, "content", "config", "projects.json"));
const OUTPUT_DIR = path.resolve(process.env.REFERENCE_SYNC_OUTPUT_DIR || path.join(ROOT, "content", "references", "generated"));
const STATE_PATH = path.join(OUTPUT_DIR, ".sync-state.json");
const USER_AGENT = "SamuelPortal-Chat-reference-sync";
const FETCH_TIMEOUT_MS = 20_000;
const CONCURRENCY = 4;
const MAX_AGE_HOURS = Number(process.env.REFERENCE_SYNC_MAX_AGE_HOURS || 24);
const MAX_AGE_MS = (Number.isFinite(MAX_AGE_HOURS) && MAX_AGE_HOURS > 0 ? MAX_AGE_HOURS : 24) * 60 * 60 * 1_000;
const FORCE_SYNC = process.env.REFERENCE_SYNC_FORCE === "1" || process.argv.includes("--force");
const MIN_BODY_CHARS = 40;
const MAX_FILE_CHARS = 12_000;
const TRUNCATION_NOTE = "[truncated: this shard is capped by the per-file reference budget; the upstream document continues]";
const MAX_README_CHARS = 60_000;
const MAX_DOCS_CHARS = 48_000;
const MAX_API_CHARS = 48_000;
const MAX_BUILD_CHARS = 24_000;
const MAX_LICENSE_CHARS = 24_000;
const MAX_DOC_FILES = 8;
const MAX_API_FILES = 6;
const MAX_BUILD_FILES = 3;
const MAX_LICENSE_FILES = 1;
const TOPICS = ["readme", "docs", "build", "license", "api"];
const TOPIC_TITLES = {
  readme: "README",
  docs: "documentation",
  build: "build manifest",
  license: "license",
  api: "API and contract documentation",
};
const TOPIC_LIMITS = {
  readme: { files: 1, chars: MAX_README_CHARS },
  docs: { files: MAX_DOC_FILES, chars: MAX_DOCS_CHARS },
  build: { files: MAX_BUILD_FILES, chars: MAX_BUILD_CHARS },
  license: { files: MAX_LICENSE_FILES, chars: MAX_LICENSE_CHARS },
  api: { files: MAX_API_FILES, chars: MAX_API_CHARS },
};
const README_CANDIDATES = ["README.md", "readme.md", "README.MD", "Readme.md", "README.rst", "README.txt", "README"];
const MANIFEST_PRIORITY = [
  "package.json", "go.mod", "Cargo.toml", "pyproject.toml", "pom.xml", "build.gradle",
  "build.gradle.kts", "composer.json", "Makefile", "CMakeLists.txt",
];
const LICENSE_CANDIDATES = ["LICENSE", "LICENSE.md", "LICENSE.txt", "COPYING", "COPYING.md"];
const DOCS_CANDIDATES = [
  "docs/README.md", "docs/index.md", "docs/index.mdx", "doc/README.md", "documentation/README.md",
];
const API_CANDIDATES = [
  "openapi.yaml", "openapi.yml", "openapi.json", "swagger.yaml", "swagger.yml", "swagger.json",
  "api.md", "API.md", "docs/api.md", "docs/api/README.md", "docs/contract.md", "contracts/README.md",
  "knowledge/README.md",
];
const TEXT_FILE = /\.(?:md|mdx|rst|txt|adoc)$/i;
const MANIFEST_FILE = /^(?:package\.json|go\.mod|Cargo\.toml|pyproject\.toml|pom\.xml|build\.gradle(?:\.kts)?|composer\.json|Makefile|CMakeLists\.txt)$/;
const LICENSE_FILE = /^(?:licen[cs]e|copying)(?:\.[a-z0-9]+)?$/i;
const DOCS_PREFIX = /^(?:docs?|documentation)\//i;
const API_PATH = /(?:^|\/)(?:openapi|swagger|asyncapi)(?:[._-][^/]*)?\.(?:ya?ml|json)$|(?:^|\/)(?:api|apis|contract|contracts|adr|adrs|knowledge)(?:\/|$)|(?:^|\/)(?:api|contract|contracts)\.(?:md|mdx|ya?ml|json)$/i;
const NOISE_FILE = /^(?:contributing|changelog|changes|code_of_conduct|security|support)(?:\.|\/|$)/i;
const EXCLUDED_SECTION = /^(?:contribut(?:ing|ors?)|license|licence|acknowledg(?:e)?ments?|code of conduct|security(?: policy)?)\b/i;
const BADGE_HOST = /(?:shields\.io|badge\.fury|badgen\.net|badge\.svg|travis-ci\.(?:org|com)|circleci\.com|codecov\.io|coveralls\.io|codeclimate\.com|sonarcloud\.io|snyk\.io|\/actions\/workflows\/|github\.com\/[^/\s]+\/[^/\s]+\/actions)/i;
const NON_ENGLISH_README = /\.(?:zh|ja|ko|ru|fr|de|es|pt|tr|it|pl|vi)(?:[-_.]|$)/i;

function log(message) {
  process.stdout.write(`[${new Date().toISOString()}] ${message}\n`);
}

function warn(message) {
  process.stderr.write(`[${new Date().toISOString()}] WARN ${message}\n`);
}

function fail(message) {
  process.stderr.write(`[${new Date().toISOString()}] FAIL ${message}\n`);
}

function stripHtmlComments(markdown) {
  return markdown.replace(/<!--[\s\S]*?-->/g, "");
}

function isBadgeOnly(line) {
  const withoutBadges = line
    .replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/<img\b[^>]*>/gi, "")
    .replace(/<a\b[^>]*>|<\/a>/gi, "")
    .replace(/\s+/g, "");
  return withoutBadges === "";
}

export function stripBadges(markdown) {
  const lines = markdown.split("\n").filter((line) => !(BADGE_HOST.test(line) && isBadgeOnly(line)));
  return lines
    .filter((line) => !/^<\/?(?:p|div|h[1-6]|center|a)\b[^>]*>$/i.test(line.trim()))
    .join("\n");
}

export function stripExcludedSections(markdown) {
  const kept = [];
  let skipLevel = 0;
  let inFence = false;
  for (const line of markdown.split("\n")) {
    if (/^\s*(?:```|~~~)/.test(line)) inFence = !inFence;
    const heading = inFence ? null : line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      const level = heading[1].length;
      if (skipLevel && level <= skipLevel) skipLevel = 0;
      if (!skipLevel && EXCLUDED_SECTION.test(heading[2].trim())) {
        skipLevel = level;
        continue;
      }
    }
    if (!skipLevel) kept.push(line);
  }
  return kept.join("\n");
}

export function cleanReadme(markdown) {
  return stripExcludedSections(stripBadges(stripHtmlComments(markdown)))
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function cleanPlainText(text) {
  return stripHtmlComments(text).replace(/\r\n/g, "\n").replace(/[ \t]+$/gm, "").trim();
}

export function readableLength(text) {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[`*_>#|[\]()-]/g, " ")
    .replace(/\s/g, "").length;
}

export function isEnglishDominant(text) {
  const cjk = (text.match(/[\u3400-\u4dbf\u4e00-\u9fff]/g) || []).length;
  const latin = (text.match(/[A-Za-z]/g) || []).length;
  if (cjk < 20) return true;
  return cjk / (cjk + latin) < 0.2;
}

function yamlText(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function slugFor(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export function shardFileName(projectName, topic) {
  return `${slugFor(projectName)}.${topic}.md`;
}

export function translatedShardFileName(projectName, topic) {
  return `${slugFor(projectName)}.${topic}.en.md`;
}

export function applyTranslationState(topicState, { canonicalFile, sourceShardFile, fetchedAt }) {
  const state = {
    ...topicState,
    status: "ok",
    lastAttemptAt: fetchedAt,
    lastSuccessAt: topicState?.lastSuccessAt || fetchedAt,
    file: canonicalFile,
    lang: "en",
    contentStatus: "canonical",
  };
  if (sourceShardFile) {
    state.sourceShard = { file: sourceShardFile, lang: "zh", status: "superseded" };
  }
  return state;
}

export function isFreshShard(state, now = Date.now(), maxAgeMs = MAX_AGE_MS) {
  if (!state || state.status !== "ok" || !state.lastSuccessAt || !state.file) return false;
  if (!state.lang || !state.contentStatus) return false;
  const lastSuccess = Date.parse(state.lastSuccessAt);
  return Number.isFinite(lastSuccess) && now - lastSuccess < maxAgeMs;
}

function repositoryParts(project) {
  const url = new URL(project.repository);
  const [owner, repo] = url.pathname.split("/").filter(Boolean);
  if (!owner || !repo) throw new Error(`invalid repository URL: ${project.repository}`);
  return { owner, repo };
}

function blobUrl(owner, repo, branch, filePath) {
  return `https://github.com/${owner}/${repo}/blob/${branch}/${filePath.split("/").map(encodeURIComponent).join("/")}`;
}

function rawUrl(owner, repo, branch, filePath) {
  return `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${filePath.split("/").map(encodeURIComponent).join("/")}`;
}

function requestHeaders(token, accept = "application/vnd.github+json") {
  const headers = {
    "User-Agent": USER_AGENT,
    Accept: accept,
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function fetchWithRetry(url, options) {
  let lastError;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetch(url, { ...options, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (response.status < 500 || attempt === 1) return response;
    } catch (error) {
      lastError = error;
      if (attempt === 1) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw lastError;
}

async function fetchJson(url, token) {
  const response = await fetchWithRetry(url, { headers: requestHeaders(token) });
  if (!response.ok) {
    const remaining = response.headers.get("x-ratelimit-remaining");
    const reset = response.headers.get("x-ratelimit-reset");
    const suffix = remaining === "0" && reset ? `; rate limit resets at ${new Date(Number(reset) * 1_000).toISOString()}` : "";
    throw new Error(`GitHub API HTTP ${response.status}${suffix}`);
  }
  return response.json();
}

async function fetchMetadata(project, token) {
  const { owner, repo } = repositoryParts(project);
  const data = await fetchJson(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
    token,
  );
  return {
    fullName: typeof data.full_name === "string" ? data.full_name : `${owner}/${repo}`,
    description: typeof data.description === "string" ? data.description : "",
    topics: Array.isArray(data.topics) ? data.topics.filter((topic) => typeof topic === "string") : [],
    pushedAt: typeof data.pushed_at === "string" ? data.pushed_at : "",
    defaultBranch: typeof data.default_branch === "string" && data.default_branch ? data.default_branch : "main",
  };
}

async function fetchTree(project, metadata, token) {
  const { owner, repo } = repositoryParts(project);
  const branch = metadata.defaultBranch.split("/").map(encodeURIComponent).join("/");
  const data = await fetchJson(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${branch}?recursive=1`,
    token,
  );
  if (!Array.isArray(data.tree)) throw new Error("GitHub tree response missing entries");
  return data.tree
    .filter((entry) => entry && entry.type === "blob" && typeof entry.path === "string")
    .map((entry) => entry.path);
}

async function fetchRawFile(owner, repo, branch, filePath) {
  const response = await fetchWithRetry(rawUrl(owner, repo, branch, filePath), { headers: { "User-Agent": USER_AGENT } });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`raw HTTP ${response.status}: ${filePath}`);
  const text = await response.text();
  if (!text.trim()) return null;
  // Keep the full body: GitHub raw does not cap file length, and slicing here cut
  // sentences mid-word. The per-file budget is applied on a line boundary when the
  // shard is assembled.
  return text;
}

export function truncateAtSentenceBoundary(text, limit) {
  if (text.length <= limit) return { text, truncated: false };
  const window = text.slice(0, limit);
  const sentence = /[。！？；!?;](?=[”"』」）)\]]|\s|$)|\.(?=\s|$)/g;
  let end = -1;
  for (const match of window.matchAll(sentence)) {
    const candidate = match.index + match[0].length;
    // Skip cuts that would leave a bare list marker or heading fragment as the
    // last visible line; a whole sentence must survive.
    const lastLine = window.slice(window.lastIndexOf("\n", candidate - 1) + 1, candidate).trim();
    if (lastLine.replace(/^[-*+>]\s*|\d+[.、)]\s*|#+\s*/, "").length >= 8) end = candidate;
  }
  if (end < limit * 0.5) end = window.lastIndexOf("\n");
  const at = end > limit * 0.5 ? end : limit;
  return { text: text.slice(0, at).trimEnd(), truncated: true };
}

function rootFiles(paths) {
  return paths.filter((filePath) => !filePath.includes("/"));
}

function byPriority(priority) {
  return (a, b) => {
    const left = priority.findIndex((candidate) => candidate.toLowerCase() === a.toLowerCase());
    const right = priority.findIndex((candidate) => candidate.toLowerCase() === b.toLowerCase());
    const leftRank = left === -1 ? priority.length : left;
    const rightRank = right === -1 ? priority.length : right;
    return leftRank - rightRank || a.length - b.length || a.localeCompare(b);
  };
}

function selectReadme(paths) {
  const candidates = rootFiles(paths).filter((filePath) => /^readme(?:[._-][a-z0-9_-]+)?(?:\.(?:md|mdx|rst|txt))?$/i.test(filePath));
  const english = candidates.filter((filePath) => !NON_ENGLISH_README.test(filePath));
  return (english.length > 0 ? english : candidates).sort(byPriority(["README.md", "README", "readme.md"])).slice(0, 1);
}

function isNoisePath(filePath) {
  return NOISE_FILE.test(filePath.split("/").pop() || "");
}

function selectDocs(paths) {
  return paths
    .filter((filePath) => DOCS_PREFIX.test(filePath) && TEXT_FILE.test(filePath) && !API_PATH.test(filePath) && !isNoisePath(filePath))
    .sort((a, b) => {
      const aIndex = /(?:^|\/)(?:readme|index)\./i.test(a) ? 0 : 1;
      const bIndex = /(?:^|\/)(?:readme|index)\./i.test(b) ? 0 : 1;
      return aIndex - bIndex || a.split("/").length - b.split("/").length || a.localeCompare(b);
    })
    .slice(0, MAX_DOC_FILES);
}

function selectBuild(paths) {
  return rootFiles(paths)
    .filter((filePath) => MANIFEST_FILE.test(filePath))
    .sort(byPriority(MANIFEST_PRIORITY))
    .slice(0, MAX_BUILD_FILES);
}

function selectLicense(paths) {
  return rootFiles(paths).filter((filePath) => LICENSE_FILE.test(filePath)).slice(0, MAX_LICENSE_FILES);
}

function selectApi(paths) {
  return paths
    .filter((filePath) => API_PATH.test(filePath) && /\.(?:md|mdx|rst|txt|ya?ml|json|adoc)$/i.test(filePath) && !isNoisePath(filePath))
    .sort((a, b) => {
      const aSpec = /(?:^|\/)(?:openapi|swagger|asyncapi)/i.test(a) ? 0 : 1;
      const bSpec = /(?:^|\/)(?:openapi|swagger|asyncapi)/i.test(b) ? 0 : 1;
      return aSpec - bSpec || a.split("/").length - b.split("/").length || a.localeCompare(b);
    })
    .slice(0, MAX_API_FILES);
}

export function selectTopicFiles(topic, paths) {
  switch (topic) {
    case "readme": return selectReadme(paths);
    case "docs": return selectDocs(paths);
    case "build": return selectBuild(paths);
    case "license": return selectLicense(paths);
    case "api": return selectApi(paths);
    default: return [];
  }
}

async function collectTopicFiles(topic, { owner, repo, branch, treePaths }) {
  if (treePaths) {
    const selected = selectTopicFiles(topic, treePaths).slice(0, TOPIC_LIMITS[topic].files);
    const files = await Promise.all(selected.map(async (filePath) => {
      const text = await fetchRawFile(owner, repo, branch, filePath);
      return text ? { path: filePath, text } : null;
    }));
    return files.filter(Boolean);
  }

  const candidates = {
    readme: README_CANDIDATES,
    docs: DOCS_CANDIDATES,
    build: MANIFEST_PRIORITY,
    license: LICENSE_CANDIDATES,
    api: API_CANDIDATES,
  }[topic];
  const found = [];
  for (const candidate of candidates) {
    if (found.length >= TOPIC_LIMITS[topic].files) break;
    const text = await fetchRawFile(owner, repo, branch, candidate);
    if (text) found.push({ path: candidate, text });
    if (topic === "readme" && found.length > 0) break;
  }
  return found;
}

function prepareTopicText(topic, text) {
  return topic === "readme" || topic === "docs" || topic === "api" ? cleanReadme(text) : cleanPlainText(text);
}

export function buildTopicDocument({ project, metadata, topic, files, fetchedAt, owner, repo }) {
  const prose = topic === "readme" || topic === "docs" || topic === "api";
  const limit = TOPIC_LIMITS[topic];
  let remaining = limit.chars;
  const prepared = [];
  for (const file of files.slice(0, limit.files)) {
    if (remaining <= 0) break;
    const preparedText = prepareTopicText(topic, file.text);
    const { text, truncated } = truncateAtSentenceBoundary(preparedText, Math.min(MAX_FILE_CHARS, remaining));
    if (!text) continue;
    const withNote = truncated ? `${text}\n\n${TRUNCATION_NOTE}` : text;
    prepared.push({ path: file.path, text: withNote });
    remaining -= withNote.length;
  }
  if (prepared.length === 0) {
    throw new Error(files.length === 0 ? `no ${topic} content` : `${topic} body empty after cleaning`);
  }
  const combined = prepared.map((file) => file.text).join("\n");
  if (prose && readableLength(combined) < MIN_BODY_CHARS) {
    throw new Error(`${topic} body empty after cleaning`);
  }
  const chinese = !isEnglishDominant(combined);
  const lang = chinese ? "zh" : "en";
  const contentStatus = chinese ? "needs-translation" : "canonical";

  const branch = metadata.defaultBranch;
  const primaryUrl = blobUrl(owner, repo, branch, prepared[0].path);
  const description = yamlText(metadata.description) || "No repository description.";
  const topics = metadata.topics.map(yamlText).filter(Boolean).join(", ");
  const publishedAt = /^\d{4}-\d{2}-\d{2}/.test(metadata.pushedAt)
    ? metadata.pushedAt.slice(0, 10)
    : fetchedAt.slice(0, 10);
  const frontmatter = [
    "---",
    `title: ${yamlText(`${project.displayName} ${TOPIC_TITLES[topic]}`)}`,
    `url: ${primaryUrl}`,
    `publishedAt: ${publishedAt}`,
    `summary: ${description}`,
    `tags: ${topics || project.name}`,
    `lang: ${lang}`,
    `status: ${contentStatus}`,
    "source: github",
    `topic: ${topic}`,
    `repo: ${metadata.fullName}`,
    `branch: ${branch}`,
    `fetchedAt: ${fetchedAt}`,
    "---",
    "",
  ].join("\n");

  const sourceBlock = [
    `# ${yamlText(project.displayName)} ${TOPIC_TITLES[topic]}`,
    "",
    `> Source: ${primaryUrl}`,
    `> Repository: ${metadata.fullName}`,
    `> Branch: ${branch}`,
    `> Description: ${description}`,
    `> Topics: ${topics || "n/a"}`,
    `> Last updated: ${publishedAt}`,
    `> Fetched at: ${fetchedAt}`,
    "",
  ].join("\n");

  const body = topic === "readme"
    ? prepared[0].text
    : prepared.map((file) => [
      `## ${file.path}`,
      "",
      `Source: ${blobUrl(owner, repo, branch, file.path)}`,
      "",
      file.text,
    ].join("\n")).join("\n\n");

  return {
    document: `${frontmatter}${sourceBlock}${body}\n`,
    lang,
    contentStatus,
    sourceUrl: primaryUrl,
  };
}

async function readState() {
  try {
    return JSON.parse(await readFile(STATE_PATH, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return { projects: {} };
    warn(`state file unreadable, starting fresh: ${error.message}`);
    return { projects: {} };
  }
}

function assertInsideOutput(filePath) {
  const relative = path.relative(OUTPUT_DIR, filePath);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error(`refusing to write outside ${OUTPUT_DIR}`);
  }
  if (/\.en\.md$/i.test(filePath)) {
    throw new Error("refusing to overwrite a manual English source file");
  }
}

async function fileExists(filePath) {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function writeAtomic(filePath, content) {
  assertInsideOutput(filePath);
  const temporary = `${filePath}.${process.pid}.tmp`;
  await writeFile(temporary, content, "utf8");
  await rename(temporary, filePath);
}

async function markShardSuperseded(filePath, canonicalName) {
  let raw;
  try {
    raw = await readFile(filePath, "utf8");
  } catch {
    return;
  }
  if (!raw.startsWith("---\n")) return;
  const end = raw.indexOf("\n---", 4);
  if (end === -1) return;
  let frontmatter = raw.slice(4, end);
  if (/^status:.*$/m.test(frontmatter)) {
    frontmatter = frontmatter.replace(/^status:.*$/m, "status: superseded");
  } else {
    frontmatter += "\nstatus: superseded";
  }
  if (/^canonical:.*$/m.test(frontmatter)) {
    frontmatter = frontmatter.replace(/^canonical:.*$/m, `canonical: ${canonicalName}`);
  } else {
    frontmatter += `\ncanonical: ${canonicalName}`;
  }
  const next = `---\n${frontmatter}${raw.slice(end)}`;
  if (next === raw) return;
  const temporary = `${filePath}.${process.pid}.tmp`;
  await writeFile(temporary, next, "utf8");
  await rename(temporary, filePath);
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}

async function loadConfig() {
  const config = JSON.parse(await readFile(CONFIG_PATH, "utf8"));
  if (!Array.isArray(config.projects) || config.projects.length === 0) {
    throw new Error("content/config/projects.json has no projects");
  }
  const names = new Set();
  for (const project of config.projects) {
    if (!project.name || !project.repository || !project.displayName) {
      throw new Error(`invalid project entry: ${JSON.stringify(project)}`);
    }
    if (names.has(project.name)) throw new Error(`duplicate project: ${project.name}`);
    names.add(project.name);
  }
  return config;
}

function selectedProjects(projects) {
  const fromEnv = (process.env.REFERENCE_SYNC_ONLY || "").split(",").map((name) => name.trim()).filter(Boolean);
  const fromArg = process.argv
    .filter((value) => value.startsWith("--only="))
    .flatMap((value) => value.slice("--only=".length).split(","))
    .map((name) => name.trim())
    .filter(Boolean);
  const only = new Set([...fromEnv, ...fromArg]);
  return only.size > 0 ? projects.filter((project) => only.has(project.name)) : projects;
}

async function syncProject(project, token, fetchedAt, previousProject) {
  const { owner, repo } = repositoryParts(project);
  const previousTopics = previousProject?.topics || {};
  const warnings = [];
  const now = Date.parse(fetchedAt);
  const fresh = {};
  const translated = {};
  for (const topic of TOPICS) {
    translated[topic] = await fileExists(path.join(OUTPUT_DIR, translatedShardFileName(project.name, topic)));
    const recordedFile = previousTopics[topic]?.file ? path.join(ROOT, previousTopics[topic].file) : null;
    fresh[topic] = !FORCE_SYNC &&
      isFreshShard(previousTopics[topic], now) &&
      await fileExists(path.join(OUTPUT_DIR, shardFileName(project.name, topic))) &&
      (!recordedFile || await fileExists(recordedFile));
  }

  const translatedStates = {};
  for (const topic of TOPICS) {
    if (!translated[topic]) continue;
    const shardPath = path.join(OUTPUT_DIR, shardFileName(project.name, topic));
    const canonicalPath = path.join(OUTPUT_DIR, translatedShardFileName(project.name, topic));
    translatedStates[topic] = applyTranslationState(previousTopics[topic], {
      canonicalFile: path.relative(ROOT, canonicalPath),
      sourceShardFile: path.relative(ROOT, shardPath),
      fetchedAt,
    });
    if (await fileExists(shardPath)) await markShardSuperseded(shardPath, path.basename(canonicalPath));
  }
  const withTranslations = { ...previousTopics, ...translatedStates };
  const needsSync = TOPICS.some((topic) => !fresh[topic] && !translated[topic]);
  if (!needsSync) {
    log(`SKIP ${project.name}: all shards fresh or translated (max age ${MAX_AGE_MS / 3_600_000}h)`);
    return { status: "skipped", state: { ...previousProject, topics: withTranslations } };
  }

  let metadata;
  try {
    metadata = await fetchMetadata(project, token);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    fail(`${project.name}: metadata unavailable: ${message}`);
    return {
      status: "failed",
      state: {
        ...previousProject,
        lastAttemptAt: fetchedAt,
        status: "failed",
        error: message,
        warnings,
        topics: withTranslations,
      },
    };
  }

  let treePaths = null;
  try {
    treePaths = await fetchTree(project, metadata, token);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    warnings.push(`tree listing unavailable: ${message}`);
    warn(`${project.name}: tree listing unavailable, falling back to known paths: ${message}`);
  }

  const branch = metadata.defaultBranch;
  const topics = { ...withTranslations };
  let succeeded = 0;
  let failed = 0;
  const missing = [];
  const freshCount = TOPICS.filter((topic) => fresh[topic] || translated[topic]).length;

  for (const topic of TOPICS) {
    const previous = previousTopics[topic] || {};
    const filePath = path.join(OUTPUT_DIR, shardFileName(project.name, topic));
    if (translated[topic]) {
      log(`TRANSLATED ${project.name}/${topic}: canonical ${translatedStates[topic].file} (source ${translatedStates[topic].sourceShard.file}, superseded)`);
      continue;
    }
    if (fresh[topic]) {
      log(`SKIP ${project.name}/${topic}: shard fresh (max age ${MAX_AGE_MS / 3_600_000}h)`);
      continue;
    }
    try {
      const files = await collectTopicFiles(topic, { owner, repo, branch, treePaths });
      if (files.length === 0) {
        missing.push(topic);
        topics[topic] = {
          ...previous,
          status: "missing",
          lastAttemptAt: fetchedAt,
          reason: treePaths ? `no ${topic} files in repository` : `not found via known paths (tree listing unavailable)`,
        };
        const kept = previous.file || await fileExists(filePath) ? " (kept existing shard)" : "";
        log(`MISSING ${project.name}/${topic}: ${topics[topic].reason}${kept}`);
        continue;
      }
      const built = buildTopicDocument({ project, metadata, topic, files, fetchedAt, owner, repo });
      await writeAtomic(filePath, built.document);
      succeeded += 1;
      topics[topic] = {
        ...previous,
        status: "ok",
        lastAttemptAt: fetchedAt,
        lastSuccessAt: fetchedAt,
        file: path.relative(ROOT, filePath),
        bytes: Buffer.byteLength(built.document),
        sources: files.map(({ path: filePathName }) => filePathName),
        sourceUrl: built.sourceUrl,
        lang: built.lang,
        contentStatus: built.contentStatus,
        error: undefined,
        reason: undefined,
      };
      log(`OK ${project.name}/${topic} -> ${path.relative(ROOT, filePath)} (${Buffer.byteLength(built.document)} bytes, ${files.length} source${files.length === 1 ? "" : "s"}, ${built.lang}/${built.contentStatus})`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failed += 1;
      topics[topic] = {
        ...previous,
        status: "failed",
        lastAttemptAt: fetchedAt,
        error: message,
      };
      fail(`${project.name}/${topic}: ${message}${previous.file || await fileExists(filePath) ? " (kept existing shard)" : " (no shard written)"}`);
    }
  }

  return {
    status: failed > 0 ? (succeeded + freshCount > 0 ? "partial" : "failed") : "ok",
    state: {
      lastAttemptAt: fetchedAt,
      lastSuccessAt: succeeded > 0 ? fetchedAt : previousProject?.lastSuccessAt,
      status: failed > 0 ? (succeeded + freshCount > 0 ? "partial" : "failed") : "ok",
      topics,
      missing,
      warnings,
    },
  };
}

export function buildTranslationQueue(entries, generatedAt) {
  const rows = entries.map((entry) => `| ${entry.project} | ${entry.topic} | ${entry.file} | ${entry.sourceUrl} | ${entry.fetchedAt} |`);
  const frontmatter = [
    "---",
    "title: Reference translation queue",
    `publishedAt: ${generatedAt.slice(0, 10)}`,
    "summary: Generated shards whose source is Chinese and whose status is needs-translation.",
    "tags: translation, queue, generated",
    "lang: en",
    "status: index",
    "source: reference-sync",
    `fetchedAt: ${generatedAt}`,
    "---",
    "",
  ].join("\n");
  const body = [
    "# Reference translation queue",
    "",
    `> Updated: ${generatedAt}`,
    `> Pending shards: ${entries.length}`,
    "",
    entries.length === 0
      ? "None pending. Every Chinese shard has an English canonical."
      : [
        "| Project | Topic | Shard | Source | Fetched at |",
        "| --- | --- | --- | --- | --- |",
        ...rows,
      ].join("\n"),
    "",
  ].join("\n");
  return `${frontmatter}${body}`;
}

export function translationEntries(projectStates, projects) {
  const displayNames = new Map(projects.map((project) => [project.name, project.displayName]));
  return Object.entries(projectStates)
    .flatMap(([projectName, projectState]) => Object.entries(projectState?.topics || {})
      .filter(([, topic]) => topic.status === "ok" &&
        topic.contentStatus === "needs-translation" &&
        topic.sourceShard?.status !== "superseded")
      .map(([topic, topicState]) => ({
        project: displayNames.get(projectName) || projectName,
        topic,
        file: topicState.file,
        sourceUrl: topicState.sourceUrl || "",
        fetchedAt: topicState.lastSuccessAt || "",
      })))
    .sort((a, b) => a.project.localeCompare(b.project) || a.topic.localeCompare(b.topic));
}

async function main() {
  const config = await loadConfig();
  const projects = selectedProjects(config.projects);
  const token = process.env.GITHUB_TOKEN?.trim() || undefined;
  const fetchedAt = new Date().toISOString();
  const previous = await readState();
  await mkdir(OUTPUT_DIR, { recursive: true });

  log(`reference sync start: ${projects.length} projects, topics=${TOPICS.join(",")}${token ? " (authenticated)" : " (unauthenticated)"}`);
  if (!token) {
    warn("GitHub 未认证：API 配额 60 次/小时，本次拉取可能不完整；配置 GITHUB_TOKEN 后重新运行。");
  }

  const results = await mapLimit(projects, CONCURRENCY, async (project) => ({
    project,
    ...await syncProject(project, token, fetchedAt, previous.projects?.[project.name]),
  }));

  const projectStates = { ...(previous.projects || {}) };
  for (const result of results) projectStates[result.project.name] = result.state;

  const topicStates = Object.values(projectStates).flatMap((projectState) => Object.values(projectState?.topics || {}));
  const okCount = topicStates.filter((topic) => topic.status === "ok").length;
  const missingCount = topicStates.filter((topic) => topic.status === "missing").length;
  const translationQueue = translationEntries(projectStates, config.projects);
  const failedTopics = results.flatMap((result) => Object.entries(result.state?.topics || {})
    .filter(([, topic]) => topic.status === "failed")
    .map(([topic]) => `${result.project.name}/${topic}`));
  const missingTopics = results.flatMap((result) => Object.entries(result.state?.topics || {})
    .filter(([, topic]) => topic.status === "missing")
    .map(([topic]) => `${result.project.name}/${topic}`));
  const failedProjects = results.filter((result) => result.status === "failed").map((result) => result.project.name);
  const noFailures = failedTopics.length === 0 && failedProjects.length === 0;
  const wroteShard = results.some((result) => Object.values(result.state?.topics || {}).some((topic) => topic.status === "ok"));
  const nextState = {
    lastRunAt: fetchedAt,
    lastSuccessAt: wroteShard ? fetchedAt : previous.lastSuccessAt || null,
    lastFullSuccessAt: noFailures ? fetchedAt : previous.lastFullSuccessAt || null,
    github: {
      authenticated: Boolean(token),
      limitPerHour: token ? 5000 : 60,
      mayBeIncomplete: !token,
    },
    warnings: token ? [] : ["GitHub 未认证：API 配额 60 次/小时，可能不完整"],
    translationQueue,
    projects: projectStates,
  };
  await writeAtomic(STATE_PATH, `${JSON.stringify(nextState, null, 2)}\n`);

  const queuePath = path.join(OUTPUT_DIR, "_translation-queue.md");
  await writeAtomic(queuePath, buildTranslationQueue(translationQueue, fetchedAt));
  log(`translation queue: ${translationQueue.length} pending -> ${path.relative(ROOT, queuePath)}`);

  log(`reference sync done: ${okCount} shards ok, ${missingCount} missing, ${translationQueue.length} needs-translation, ${failedTopics.length} failed, lastSuccessAt=${nextState.lastSuccessAt || "never"}, lastFullSuccessAt=${nextState.lastFullSuccessAt || "never"}`);
  if (missingTopics.length > 0) log(`missing topics: ${missingTopics.join(", ")}`);
  if (failedTopics.length > 0) fail(`failed topics: ${failedTopics.join(", ")}`);
  if (failedProjects.length > 0) fail(`failed projects: ${failedProjects.join(", ")}`);
  if (failedTopics.length > 0 || failedProjects.length > 0) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    fail(`reference sync aborted: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
