#!/usr/bin/env node
/**
 * 从 content/config/projects.json 拉取各仓库的仓库事实，按「项目 × 主题」生成英文资料分片。
 *
 * 主题：readme、docs、build、license、api、stack。
 * 输出：content/references/generated/<project>.<topic>.md
 * 状态：content/references/generated/.sync-state.json
 *
 * 规则：
 * - 单仓失败隔离，失败项在输出里列出，不覆盖旧分片；
 * - 主题无内容记为 missing，不以同类项目推测；
 * - stack 主题只从清单文件（package.json、go.mod、Cargo.toml 等）提取运行时、语言、
 *   框架、主要依赖与构建工具，每个字段带清单文件来源；清单缺失或无法解析记为 missing；
 * - 不写 content/references 根目录，不覆盖人工英文正本（*.en.md）；
 * - 中文分片可由人工译文 <project>.<topic>.en.md 转为 canonical，中文原文保留并标 superseded；
 * - 译文存在时不再重复拉取该主题，避免覆盖人工正本。
 */
import { spawn } from "node:child_process";
import { access, mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CONFIG_PATH = path.resolve(process.env.REFERENCE_SYNC_CONFIG || path.join(ROOT, "content", "config", "projects.json"));
const OUTPUT_DIR = path.resolve(process.env.REFERENCE_SYNC_OUTPUT_DIR || path.join(ROOT, "content", "references", "generated"));
const STATE_PATH = path.join(OUTPUT_DIR, ".sync-state.json");
const RUNNING_PATH = path.join(OUTPUT_DIR, ".sync-running.json");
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
const MAX_STACK_FILES = 8;
const MAX_STACK_DEPENDENCIES = 12;
const MAX_STACK_FRAMEWORKS = 8;
const MAX_STACK_RUNTIMES = 4;
const MAX_STACK_TOOLING = 6;
const TOPICS = ["readme", "docs", "build", "license", "api", "stack"];
const TOPIC_TITLES = {
  readme: "README",
  docs: "documentation",
  build: "build manifest",
  license: "license",
  api: "API and contract documentation",
  stack: "technology stack",
};
const TOPIC_LIMITS = {
  readme: { files: 1, chars: MAX_README_CHARS },
  docs: { files: MAX_DOC_FILES, chars: MAX_DOCS_CHARS },
  build: { files: MAX_BUILD_FILES, chars: MAX_BUILD_CHARS },
  license: { files: MAX_LICENSE_FILES, chars: MAX_LICENSE_CHARS },
  api: { files: MAX_API_FILES, chars: MAX_API_CHARS },
  stack: { files: MAX_STACK_FILES, chars: MAX_BUILD_CHARS },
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
const STACK_MANIFEST_FILE = /^(?:package\.json|go\.mod|Cargo\.toml|pyproject\.toml|composer\.json|requirements(?:[-_.][a-z0-9_.-]+)?\.txt|pom\.xml|build\.gradle(?:\.kts)?|CMakeLists\.txt|[a-z0-9_.-]+\.csproj|(?:Docker|Container)file(?:\.[a-z0-9_.-]+)?|Makefile)$/i;
const STACK_MANIFEST_PRIORITY = [
  "package.json", "go.mod", "Cargo.toml", "pyproject.toml", "composer.json", "requirements.txt",
  "pom.xml", "build.gradle", "build.gradle.kts", "CMakeLists.txt", "Makefile", "Dockerfile", "Containerfile",
];
const STACK_EXCLUDED_DIR = /^(?:node_modules|vendor|third_party|third-party|dist|build|target|\.git|\.next|coverage|examples?|testdata|fixtures?|samples?)\//i;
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

const GO_FRAMEWORKS = [
  [/^github\.com\/gin-gonic\/gin(?:\/|$)/i, "Gin"],
  [/^github\.com\/labstack\/echo(?:\/|$)/i, "Echo"],
  [/^github\.com\/gofiber\/fiber(?:\/|$)/i, "Fiber"],
  [/^github\.com\/go-chi\/chi(?:\/|$)/i, "Chi"],
  [/^github\.com\/gorilla\/mux(?:\/|$)/i, "Gorilla Mux"],
  [/^github\.com\/gorilla\/websocket(?:\/|$)/i, "Gorilla WebSocket"],
  [/^gorm\.io\/gorm(?:\/|$)/i, "GORM"],
  [/^github\.com\/go-webauthn\/webauthn(?:\/|$)/i, "WebAuthn"],
  [/^github\.com\/spf13\/cobra(?:\/|$)/i, "Cobra"],
  [/^github\.com\/spf13\/viper(?:\/|$)/i, "Viper"],
  [/^github\.com\/charmbracelet\/bubbletea(?:\/|$)/i, "Bubble Tea"],
  [/^github\.com\/rivo\/tview(?:\/|$)/i, "tview"],
  [/^github\.com\/gdamore\/tcell(?:\/|$)/i, "tcell"],
  [/^github\.com\/sony\/gobreaker(?:\/|$)/i, "gobreaker"],
];
const JS_FRAMEWORKS = [
  [/^next$/i, "Next.js"],
  [/^react$/i, "React"],
  [/^react-dom$/i, "React DOM"],
  [/^vue$/i, "Vue"],
  [/^nuxt$/i, "Nuxt"],
  [/^@sveltejs\/kit$/i, "SvelteKit"],
  [/^svelte$/i, "Svelte"],
  [/^@angular\/core$/i, "Angular"],
  [/^express$/i, "Express"],
  [/^fastify$/i, "Fastify"],
  [/^koa$/i, "Koa"],
  [/^@nestjs\/core$/i, "NestJS"],
  [/^electron$/i, "Electron"],
  [/^react-native$/i, "React Native"],
  [/^@tauri-apps\/api$/i, "Tauri"],
];
const JS_TOOLING = [
  [/^typescript$/i, "TypeScript"],
  [/^vite$/i, "Vite"],
  [/^@vitejs\/plugin-react$/i, "Vite React plugin"],
  [/^webpack$/i, "webpack"],
  [/^rollup$/i, "Rollup"],
  [/^esbuild$/i, "esbuild"],
  [/^tsup$/i, "tsup"],
  [/^eslint$/i, "ESLint"],
  [/^oxlint$/i, "oxlint"],
  [/^prettier$/i, "Prettier"],
  [/^vitest$/i, "Vitest"],
  [/^jest$/i, "Jest"],
  [/^@playwright\/test$/i, "Playwright"],
];
const RUST_FRAMEWORKS = [
  [/^axum$/i, "Axum"],
  [/^actix-web$/i, "Actix Web"],
  [/^rocket$/i, "Rocket"],
  [/^warp$/i, "Warp"],
  [/^tokio$/i, "Tokio"],
  [/^sqlx$/i, "SQLx"],
  [/^diesel$/i, "Diesel"],
  [/^tonic$/i, "Tonic"],
  [/^tower$/i, "Tower"],
];
const PYTHON_FRAMEWORKS = [
  [/^django$/i, "Django"],
  [/^flask$/i, "Flask"],
  [/^fastapi$/i, "FastAPI"],
  [/^starlette$/i, "Starlette"],
  [/^uvicorn$/i, "Uvicorn"],
  [/^gunicorn$/i, "Gunicorn"],
  [/^celery$/i, "Celery"],
  [/^sqlalchemy$/i, "SQLAlchemy"],
  [/^pydantic$/i, "Pydantic"],
  [/^scrapy$/i, "Scrapy"],
];
const PYTHON_TOOLING = [
  [/^setuptools$/i, "setuptools"],
  [/^hatchling$/i, "hatchling"],
  [/^poetry-core$/i, "Poetry"],
  [/^maturin$/i, "maturin"],
  [/^uv$/i, "uv"],
  [/^pip$/i, "pip"],
];
const PHP_FRAMEWORKS = [
  [/^laravel\/framework$/i, "Laravel"],
  [/^symfony\/framework-bundle$/i, "Symfony"],
  [/^doctrine\/orm$/i, "Doctrine ORM"],
  [/^monolog\/monolog$/i, "Monolog"],
  [/^guzzlehttp\/guzzle$/i, "Guzzle"],
  [/^predis\/predis$/i, "Predis"],
];
const DOTNET_FRAMEWORKS = [
  [/^Microsoft\.EntityFrameworkCore(?:\.|$)/i, "Entity Framework Core"],
  [/^Microsoft\.AspNetCore(?:\.|$)/i, "ASP.NET Core"],
  [/^Newtonsoft\.Json$/i, "Newtonsoft.Json"],
  [/^Serilog(?:\.|$)/i, "Serilog"],
];

export class StackManifestError extends Error {
  constructor(message) {
    super(message);
    this.name = "StackManifestError";
    this.code = "STACK_UNPARSABLE";
  }
}

function uniqueValues(values) {
  return [...new Set(values.filter(Boolean))];
}

function dependencyName(spec) {
  const trimmed = String(spec).trim().replace(/^['"]|['"]$/g, "");
  const match = trimmed.match(/^[A-Za-z0-9_.@/-]+/);
  return (match ? match[0] : trimmed).toLowerCase();
}

function classifyDependencies(dependencies, table) {
  const frameworks = [];
  const others = [];
  for (const dependency of dependencies) {
    const name = dependencyName(dependency.name || dependency);
    const hit = table.find(([pattern]) => pattern.test(name));
    if (hit) frameworks.push(hit[1]);
    else others.push(dependency.display || String(dependency));
  }
  return { frameworks: uniqueValues(frameworks), others };
}

function emptyStackSummary() {
  return { runtime: [], language: [], frameworks: [], dependencies: [], tooling: [] };
}

function parseGoMod(text) {
  const summary = emptyStackSummary();
  const goVersion = text.match(/^go\s+(\S+)/m);
  if (goVersion) summary.runtime.push(`Go ${goVersion[1]}`);
  summary.language.push("Go");
  const dependencies = [];
  let inRequireBlock = false;
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (/^require\s*\($/.test(line)) {
      inRequireBlock = true;
      continue;
    }
    if (inRequireBlock && line === ")") {
      inRequireBlock = false;
      continue;
    }
    const match = inRequireBlock
      ? line.match(/^(\S+)\s+(v\S+)/)
      : line.match(/^require\s+(\S+)\s+(v\S+)$/);
    if (!match || /\/\/\s*indirect\b/.test(line)) continue;
    dependencies.push({ name: match[1], display: `${match[1]} ${match[2]}` });
  }
  const classified = classifyDependencies(dependencies, GO_FRAMEWORKS);
  summary.frameworks = classified.frameworks;
  summary.dependencies = classified.others;
  summary.tooling.push("Go modules");
  return summary;
}

function parsePackageJson(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new StackManifestError(`package.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!data || typeof data !== "object") throw new StackManifestError("package.json is not an object");
  const summary = emptyStackSummary();
  if (typeof data.engines?.node === "string") summary.runtime.push(`Node.js ${data.engines.node}`);
  if (typeof data.packageManager === "string") summary.tooling.push(data.packageManager);
  const dependencies = Object.entries(data.dependencies || {}).map(([name, version]) => ({ name, display: `${name} ${version}` }));
  const devDependencies = Object.entries(data.devDependencies || {}).map(([name, version]) => ({ name, display: `${name} ${version}` }));
  const allNames = [...dependencies, ...devDependencies].map(({ name }) => name.toLowerCase());
  summary.language.push(allNames.includes("typescript") ? "TypeScript" : "JavaScript");
  const classified = classifyDependencies(dependencies, JS_FRAMEWORKS);
  summary.frameworks = classified.frameworks;
  summary.dependencies = classified.others;
  const tooling = classifyDependencies(devDependencies, JS_TOOLING).frameworks;
  summary.tooling.push("npm scripts", ...tooling);
  if (dependencies.length === 0 && devDependencies.length === 0) summary.tooling.push("npm");
  return summary;
}

function parseCargoToml(text) {
  const summary = emptyStackSummary();
  summary.language.push("Rust");
  summary.tooling.push("Cargo");
  let section = "";
  const dependencies = [];
  for (const rawLine of text.split("\n")) {
    const line = rawLine.replace(/\s+#.*$/, "").trim();
    const heading = line.match(/^\[([^\]]+)]$/);
    if (heading) {
      section = heading[1].trim();
      continue;
    }
    const rustVersion = line.match(/^rust-version\s*=\s*"([^"]+)"/);
    if (rustVersion) summary.runtime.push(`Rust ${rustVersion[1]}`);
    const edition = line.match(/^edition\s*=\s*"([^"]+)"/);
    if (edition) summary.runtime.push(`Rust edition ${edition[1]}`);
    if (!/(?:^|\.)(?:dependencies|dev-dependencies|build-dependencies)$/.test(section)) continue;
    const entry = line.match(/^([A-Za-z0-9_-]+)\s*=\s*(.+)$/);
    if (!entry) continue;
    const version = entry[2].match(/version\s*=\s*"([^"]+)"/);
    dependencies.push({ name: entry[1], display: version ? `${entry[1]} ${version[1]}` : entry[1] });
  }
  const classified = classifyDependencies(dependencies, RUST_FRAMEWORKS);
  summary.frameworks = classified.frameworks;
  summary.dependencies = classified.others;
  return summary;
}

function tomlArrayValues(text, sectionName, key) {
  const section = text.split(new RegExp(`^\\[${sectionName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}]\\s*$`, "m"))[1];
  if (!section) return [];
  const start = section.search(new RegExp(`^${key}\\s*=\\s*\\[`, "m"));
  if (start === -1) return [];
  const tail = section.slice(start);
  const end = tail.indexOf("]");
  if (end === -1) return [];
  return [...tail.slice(0, end).matchAll(/"([^"]+)"/g)].map((match) => match[1]);
}

function parsePyproject(text) {
  const summary = emptyStackSummary();
  summary.language.push("Python");
  const pythonVersion = text.match(/^requires-python\s*=\s*"([^"]+)"/m);
  if (pythonVersion) summary.runtime.push(`Python ${pythonVersion[1]}`);
  const dependencies = [
    ...tomlArrayValues(text, "project", "dependencies"),
    ...tomlArrayValues(text, "build-system", "requires"),
  ];
  const poetryBlock = text.split(/^\[tool\.poetry\.dependencies]\s*$/m)[1]?.split(/^\[/m)[0] || "";
  for (const line of poetryBlock.split("\n")) {
    const entry = line.match(/^([A-Za-z0-9_.-]+)\s*=\s*(.+)$/);
    if (entry && entry[1].toLowerCase() !== "python") dependencies.push(entry[1]);
  }
  const uniqueDependencies = [...new Map(dependencies.map((dependency) => [dependencyName(dependency), dependency])).values()];
  const classified = classifyDependencies(uniqueDependencies.map((dependency) => ({ name: dependency, display: dependency })), PYTHON_FRAMEWORKS);
  summary.frameworks = classified.frameworks;
  summary.dependencies = classified.others;
  const buildRequirements = tomlArrayValues(text, "build-system", "requires");
  const tooling = classifyDependencies(buildRequirements.map((name) => ({ name, display: name })), PYTHON_TOOLING).frameworks;
  summary.tooling.push(...(tooling.length > 0 ? tooling : ["pip"]));
  return summary;
}

function parseComposerJson(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new StackManifestError(`composer.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  const summary = emptyStackSummary();
  summary.language.push("PHP");
  const runtime = data.require?.php;
  if (typeof runtime === "string") summary.runtime.push(`PHP ${runtime}`);
  const dependencies = Object.entries(data.require || {})
    .filter(([name]) => name.toLowerCase() !== "php")
    .map(([name, version]) => ({ name, display: `${name} ${version}` }));
  const classified = classifyDependencies(dependencies, PHP_FRAMEWORKS);
  summary.frameworks = classified.frameworks;
  summary.dependencies = classified.others;
  summary.tooling.push("Composer");
  return summary;
}

function parseRequirementsTxt(text) {
  const summary = emptyStackSummary();
  summary.language.push("Python");
  const dependencies = text.split("\n")
    .map((line) => line.replace(/\s+#.*$/, "").trim())
    .filter((line) => line && !line.startsWith("#") && !line.startsWith("-") && !line.startsWith("http"));
  const classified = classifyDependencies(dependencies.map((dependency) => ({ name: dependency, display: dependency })), PYTHON_FRAMEWORKS);
  summary.frameworks = classified.frameworks;
  summary.dependencies = classified.others;
  summary.tooling.push("pip");
  return summary;
}

function parseCsproj(text) {
  const summary = emptyStackSummary();
  summary.language.push("C#");
  const frameworks = [...text.matchAll(/<TargetFrameworks?>([^<]+)<\/TargetFrameworks?>/g)].map((match) => match[1].trim());
  summary.runtime.push(...frameworks.map((framework) => `.NET ${framework}`));
  const sdk = text.match(/<Project\b[^>]*\bSdk="([^"]+)"/i)?.[1];
  if (sdk) summary.frameworks.push(sdk.includes("Web") ? "ASP.NET Core" : sdk);
  const dependencies = [...text.matchAll(/<PackageReference\s+Include="([^"]+)"(?:\s+Version="([^"]+)")?/g)]
    .map((match) => ({ name: match[1], display: match[2] ? `${match[1]} ${match[2]}` : match[1] }));
  const classified = classifyDependencies(dependencies, DOTNET_FRAMEWORKS);
  summary.frameworks.push(...classified.frameworks);
  summary.frameworks = uniqueValues(summary.frameworks);
  summary.dependencies = classified.others;
  summary.tooling.push("dotnet CLI");
  return summary;
}

function parseDockerfile(text) {
  const summary = emptyStackSummary();
  const args = new Map([...text.matchAll(/^ARG\s+([A-Za-z_][A-Za-z0-9_]*)(?:=(\S+))?/gm)]
    .map((match) => [match[1], match[2]]));
  const images = [...text.matchAll(/^FROM\s+(\S+)(?:\s+AS\s+\S+)?/gim)]
    .map((match) => match[1].replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)}|\$([A-Za-z_][A-Za-z0-9_]*)/g,
      (raw, braced, plain) => args.get(braced || plain) || raw));
  if (images.length === 0) throw new StackManifestError("Dockerfile has no FROM instruction");
  summary.runtime.push(...images.map((image) => `image ${image}`));
  summary.tooling.push("Docker");
  return summary;
}

function parseMakefile() {
  const summary = emptyStackSummary();
  summary.tooling.push("GNU Make");
  return summary;
}

function parsePomXml(text) {
  const summary = emptyStackSummary();
  summary.tooling.push("Maven");
  const javaVersion = text.match(/<(?:java\.version|maven\.compiler\.(?:source|release|target))>([^<]+)</);
  if (javaVersion) summary.runtime.push(`Java ${javaVersion[1].trim()}`);
  if (/<java\.version>|<maven-compiler-plugin|<maven\.compiler\./.test(text)) summary.language.push("Java");
  if (/kotlin-maven-plugin/.test(text)) summary.language.push("Kotlin");
  summary.language = uniqueValues(summary.language);
  const dependencies = [...text.matchAll(/<dependency>[\s\S]*?<artifactId>([^<]+)<\/artifactId>/g)]
    .map((match) => ({ name: match[1], display: match[1] }));
  const classified = classifyDependencies(dependencies, []);
  summary.dependencies = classified.others;
  return summary;
}

function parseGradle(text) {
  const summary = emptyStackSummary();
  summary.tooling.push("Gradle");
  if (/kotlin\s*\(|<plugin>\s*org\.jetbrains\.kotlin|<plugin>\s*["']org\.jetbrains\.kotlin/i.test(text)) summary.language.push("Kotlin");
  if (/java|application|spring-boot/i.test(text)) summary.language.push("Java");
  summary.language = uniqueValues(summary.language);
  const dependencies = [...text.matchAll(/^\s*(?:implementation|api|compileOnly|runtimeOnly|testImplementation|kapt)\s*[("']+([^"')]+)/gm)]
    .map((match) => match[1].split(":").slice(0, 2).join(":"))
    .map((name) => ({ name, display: name }));
  summary.dependencies = classifyDependencies(dependencies, []).others;
  return summary;
}

function parseCMakeLists(text) {
  const summary = emptyStackSummary();
  summary.tooling.push("CMake");
  const languageLine = text.match(/enable_language\s*\(\s*([^)]+)\)/i) || text.match(/project\s*\([^)]*\bLANGUAGES\s+([^)]+)\)/i);
  if (languageLine) {
    for (const language of languageLine[1].trim().split(/\s+/)) {
      if (/^CXX$/i.test(language)) summary.language.push("C++");
      else if (/^C$/i.test(language)) summary.language.push("C");
      else summary.language.push(language);
    }
  }
  summary.language = uniqueValues(summary.language);
  return summary;
}

/**
 * 只提取清单文件里的依赖与运行时字段，返回五类事实。解析失败必须抛错，
 * 由调用方把该项目的 stack 主题记为 missing，禁止用同类项目推测。
 */
export function summarizeManifest(filePath, text) {
  const base = path.posix.basename(filePath).toLowerCase();
  if (base === "go.mod") return parseGoMod(text);
  if (base === "package.json") return parsePackageJson(text);
  if (base === "cargo.toml") return parseCargoToml(text);
  if (base === "pyproject.toml") return parsePyproject(text);
  if (base === "composer.json") return parseComposerJson(text);
  if (/^requirements(?:[-_.][a-z0-9_.-]+)?\.txt$/.test(base)) return parseRequirementsTxt(text);
  if (base.endsWith(".csproj")) return parseCsproj(text);
  if (/^(?:docker|container)file(?:\.|$)/.test(base)) return parseDockerfile(text);
  if (base === "makefile") return parseMakefile();
  if (base === "pom.xml") return parsePomXml(text);
  if (base === "build.gradle" || base === "build.gradle.kts") return parseGradle(text);
  if (base === "cmakelists.txt") return parseCMakeLists(text);
  throw new StackManifestError(`unsupported manifest: ${filePath}`);
}

function stackSummaryLines(summary, filePath) {
  const from = `(from ${filePath})`;
  const categories = [
    ["Runtime", summary.runtime.slice(0, MAX_STACK_RUNTIMES)],
    ["Language", uniqueValues(summary.language)],
    ["Frameworks", uniqueValues(summary.frameworks).slice(0, MAX_STACK_FRAMEWORKS)],
    ["Key dependencies", uniqueValues(summary.dependencies).slice(0, MAX_STACK_DEPENDENCIES)],
    ["Build tooling", uniqueValues(summary.tooling).slice(0, MAX_STACK_TOOLING)],
  ];
  return categories.map(([label, values]) => `- ${label}: ${values.length > 0 ? values.join(", ") : "not declared"} ${from}`);
}

export function buildStackDocument({ project, metadata, topic = "stack", files, fetchedAt, owner, repo }) {
  const blocks = files.map((file) => {
    let summary;
    try {
      summary = summarizeManifest(file.path, file.text);
    } catch (error) {
      if (error instanceof StackManifestError) throw error;
      throw new StackManifestError(`${file.path}: ${error instanceof Error ? error.message : String(error)}`);
    }
    return { path: file.path, lines: stackSummaryLines(summary, file.path) };
  });
  if (blocks.length === 0) throw new StackManifestError("no stack manifest content");

  const branch = metadata.defaultBranch;
  const primaryUrl = blobUrl(owner, repo, branch, blocks[0].path);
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
    `tags: ${[topics, "tech-stack", "stack"].filter(Boolean).join(", ")}`,
    "lang: en",
    "status: canonical",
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
    "> Evidence: extracted only from the listed manifest files; missing manifests are not inferred.",
    "",
  ].join("\n");

  const body = blocks.map((block) => [
    `## ${block.path}`,
    "",
    `Source: ${blobUrl(owner, repo, branch, block.path)}`,
    "",
    ...block.lines,
  ].join("\n")).join("\n\n");

  return {
    document: `${frontmatter}${sourceBlock}${body}\n`,
    lang: "en",
    contentStatus: "canonical",
    sourceUrl: primaryUrl,
  };
}

function selectStack(paths) {
  return paths
    .filter((filePath) => !STACK_EXCLUDED_DIR.test(filePath))
    .filter((filePath) => STACK_MANIFEST_FILE.test(filePath.split("/").pop() || ""))
    .sort((a, b) => {
      const depth = a.split("/").length - b.split("/").length;
      if (depth !== 0) return depth;
      const left = STACK_MANIFEST_PRIORITY.findIndex((candidate) => candidate.toLowerCase() === path.posix.basename(a).toLowerCase());
      const right = STACK_MANIFEST_PRIORITY.findIndex((candidate) => candidate.toLowerCase() === path.posix.basename(b).toLowerCase());
      return (left === -1 ? STACK_MANIFEST_PRIORITY.length : left) - (right === -1 ? STACK_MANIFEST_PRIORITY.length : right) ||
        a.localeCompare(b);
    })
    .slice(0, MAX_STACK_FILES);
}

export function selectTopicFiles(topic, paths) {
  switch (topic) {
    case "readme": return selectReadme(paths);
    case "docs": return selectDocs(paths);
    case "build": return selectBuild(paths);
    case "license": return selectLicense(paths);
    case "api": return selectApi(paths);
    case "stack": return selectStack(paths);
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
    stack: ["package.json", "go.mod", "Cargo.toml", "pyproject.toml", "composer.json", "requirements.txt", "pom.xml", "build.gradle", "Makefile", "Dockerfile", "Containerfile"],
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
      const built = topic === "stack"
        ? buildStackDocument({ project, metadata, topic, files, fetchedAt, owner, repo })
        : buildTopicDocument({ project, metadata, topic, files, fetchedAt, owner, repo });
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
      if (topic === "stack" && error?.code === "STACK_UNPARSABLE") {
        missing.push(topic);
        topics[topic] = {
          ...previous,
          status: "missing",
          lastAttemptAt: fetchedAt,
          reason: `manifest present but not parseable: ${message}`,
        };
        const kept = previous.file || await fileExists(filePath) ? " (kept existing shard)" : "";
        log(`MISSING ${project.name}/${topic}: ${topics[topic].reason}${kept}`);
        continue;
      }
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
  await writeAtomic(RUNNING_PATH, `${JSON.stringify({
    startedAt: fetchedAt,
    pid: process.pid,
    projects: projects.map((project) => project.name),
  }, null, 2)}\n`);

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
  await rm(RUNNING_PATH, { force: true });
  log(`translation queue: ${translationQueue.length} pending -> ${path.relative(ROOT, queuePath)}`);

  log(`reference sync done: ${okCount} shards ok, ${missingCount} missing, ${translationQueue.length} needs-translation, ${failedTopics.length} failed, lastSuccessAt=${nextState.lastSuccessAt || "never"}, lastFullSuccessAt=${nextState.lastFullSuccessAt || "never"}`);
  await scheduleTranslationPrewarm();
  if (missingTopics.length > 0) log(`missing topics: ${missingTopics.join(", ")}`);
  if (failedTopics.length > 0) fail(`failed topics: ${failedTopics.join(", ")}`);
  if (failedProjects.length > 0) fail(`failed projects: ${failedProjects.join(", ")}`);
  if (failedTopics.length > 0 || failedProjects.length > 0) process.exitCode = 1;
}

// Translation prewarm runs after the sync has already been written. It is
// fire-and-forget: a missing key, a crash or a slow model must never change the
// sync result. Cost accounting is written by the prewarm script itself.
async function scheduleTranslationPrewarm() {
  if (process.env.CHUNK_TRANSLATION === "false") {
    log("translation prewarm: skipped (CHUNK_TRANSLATION=false)");
    return;
  }
  try {
    const script = path.join(ROOT, "scripts", "prewarm-translations.mjs");
    const logDirectory = path.join(ROOT, ".cache");
    const logPath = path.join(logDirectory, "translation-prewarm.log");
    await mkdir(logDirectory, { recursive: true });
    const handle = await open(logPath, "a");
    try {
      const child = spawn(process.execPath, [script], {
        detached: true,
        stdio: ["ignore", handle.fd, handle.fd],
        env: process.env,
      });
      child.on("error", (error) => {
        log(`translation prewarm: spawn failed (sync unaffected): ${error instanceof Error ? error.message : String(error)}`);
      });
      child.unref();
      log(`translation prewarm: started in background -> ${path.relative(ROOT, logPath)}`);
    } finally {
      await handle.close();
    }
  } catch (error) {
    log(`translation prewarm: unavailable (sync unaffected): ${error instanceof Error ? error.message : String(error)}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    fail(`reference sync aborted: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
