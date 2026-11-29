import "server-only";

import { createHash } from "node:crypto";
import { createReferenceChunks, loadReferenceSources } from "@/lib/references";
import { tokenize } from "@/lib/text";
import type { ReferenceChunk, ReferenceSource } from "@/lib/types";

const MAX_RESPONSE_BYTES = 2_000_000;
const MAX_API_RESPONSE_BYTES = 8_000_000;
const FETCH_TIMEOUT_MS = 20_000;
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

type RemoteDocument = {
  url: string;
  title: string;
  content: string;
  keywords: string;
};

type GitHubLocation = {
  owner: string;
  repo: string;
  kind: "repository" | "blob" | "tree";
  ref?: string;
  path: string;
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
  if (githubToken && url.hostname === "api.github.com") headers.Authorization = `Bearer ${githubToken}`;
  return headers;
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

  if (location.kind === "blob") {
    const url = new URL(rawGitHubUrl(location));
    return [document(url.toString(), `${location.repo}/${location.path}`, await fetchText(url, allowedHosts, signal, fetcher, githubToken))];
  }

  const repositoryUrl = `https://api.github.com/repos/${encodeURIComponent(location.owner)}/${encodeURIComponent(location.repo)}`;
  if (location.kind === "repository") {
    const data = await fetchApiJson(new URL(`${repositoryUrl}/readme`), allowedHosts, signal, fetcher, githubToken) as { content?: string };
    if (typeof data.content !== "string") throw new Error("README_CONTENT_MISSING");
    return [document(source.url, `${location.owner}/${location.repo} README`, Buffer.from(data.content, "base64").toString("utf8"))];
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
  if (/最新|近期|现在|目前|实时|latest|current|right now/i.test(query)) return true;
  const queryTokens = [...new Set(tokenize(query))].filter((token) => !GENERIC_QUERY_TOKENS.has(token));
  if (queryTokens.length === 0) return false;
  const evidenceTokens = new Set(chunks.flatMap((chunk) => tokenize(`${chunk.title} ${chunk.locator} ${chunk.content}`)));
  const coverage = queryTokens.filter((token) => evidenceTokens.has(token)).length / queryTokens.length;
  return chunks.length === 0 || coverage < 0.8;
}

export function selectReferenceSources(query: string, sources: ReferenceSource[], localChunks: ReferenceChunk[] = []): ReferenceSource[] {
  const queryTokens = new Set(tokenize(query).filter((token) => !GENERIC_QUERY_TOKENS.has(token)));
  const anchors = new Set(localChunks.flatMap((chunk) => tokenize(`${chunk.locator} ${chunk.content}`)).filter((token) => !GENERIC_QUERY_TOKENS.has(token)));
  return sources
    .map((source) => {
      const sourceTokens = new Set(source.tokens);
      const queryMatches = [...queryTokens].filter((token) => sourceTokens.has(token)).length;
      const anchorMatches = [...anchors].filter((token) => sourceTokens.has(token)).length;
      return { source, score: queryMatches * 4 + anchorMatches };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ source }) => source);
}

export async function retrieveRemoteReferences(
  query: string,
  localChunks: ReferenceChunk[],
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<ReferenceChunk[]> {
  if (!needsRemoteReferences(query, localChunks)) return [];
  const sources = await loadReferenceSources();
  const selected = selectReferenceSources(query, sources, localChunks);
  if (selected.length === 0) return [];

  const allowedHosts = sourceHosts(selected);
  const githubToken = process.env.GITHUB_TOKEN?.trim() || undefined;
  const documentCache = new Map<string, Promise<RemoteDocument[]>>();
  const loadDocument = (source: ReferenceSource): Promise<RemoteDocument[]> => {
    const cached = documentCache.get(source.url);
    if (cached) return cached;
    const pending = (async () => {
      const location = parseGitHubUrl(source.url);
      if (location) return fetchGitHubDocuments(source, location, allowedHosts, signal, fetcher, githubToken);
      const url = assertAllowedUrl(source.url, allowedHosts);
      return [{
        url: url.toString(),
        title: source.title,
        content: await fetchText(url, allowedHosts, signal, fetcher),
        keywords: source.context,
      }];
    })();
    documentCache.set(source.url, pending);
    return pending;
  };

  const groups = await Promise.all(selected.map(async (source) => {
    try {
      return await loadDocument(source);
    } catch (error) {
      if (signal.aborted) throw error;
      return [];
    }
  }));
  const documents = new Map<string, RemoteDocument>();
  for (const group of groups) {
    for (const document of group) if (!documents.has(document.url)) documents.set(document.url, document);
  }

  return [...documents.values()].flatMap((document) => {
    const id = `web-${createHash("sha256").update(document.url).digest("hex").slice(0, 16)}`;
    return createReferenceChunks(id, document.title, document.content, {
      url: document.url,
      keywords: document.keywords,
    });
  });
}
