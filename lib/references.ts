import "server-only";

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { ReferenceChunk, ReferenceSource } from "@/lib/types";
import { tokenize } from "@/lib/text";

const REFERENCE_DIR = path.join(process.cwd(), "content", "references");
const GENERATED_DIR = path.join(REFERENCE_DIR, "generated");
const ENGLISH_SUFFIX = ".en.md";
const MAX_FILES = 50;
const MAX_FILE_BYTES = 512_000;
const MAX_CHUNK_CHARS = 1_200;
// Identity and licensing questions ("who are you", "is this open source")
// need this profile even though its file sorts late in the generated shards.
const PINNED_GENERATED_FILES = new Set(["samuelcheston.readme.md", "samuelcheston.license.md", "samuelportal-chat.docs.en.md"]);

type Frontmatter = {
  title?: string;
  url?: string;
  publishedAt?: string;
  summary?: string;
  tags?: string;
  lang?: string;
  status?: string;
  fetchedAt?: string;
};

function parseFrontmatter(raw: string): { metadata: Frontmatter; body: string } {
  if (!raw.startsWith("---\n")) {
    return { metadata: {}, body: raw };
  }

  const end = raw.indexOf("\n---", 4);
  if (end === -1) {
    return { metadata: {}, body: raw };
  }

  const metadata: Frontmatter = {};
  for (const line of raw.slice(4, end).split("\n")) {
    const separator = line.indexOf(":");
    if (separator === -1) continue;
    const key = line.slice(0, separator).trim();
    const value = line.slice(separator + 1).trim().replace(/^['"]|['"]$/g, "");
    if (key === "title" || key === "url" || key === "publishedAt" || key === "summary" || key === "tags" ||
      key === "lang" || key === "status" || key === "fetchedAt") {
      metadata[key] = value;
    }
  }

  return { metadata, body: raw.slice(end + 4).replace(/^\n/, "") };
}

function firstHeading(body: string): string | undefined {
  return body.split("\n").find((line) => /^#\s+\S/.test(line))?.replace(/^#\s+/, "").trim();
}

function safeHttpUrl(value?: string): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

function flushChunk(
  chunks: string[],
  buffer: string[],
  heading: string,
): void {
  const content = buffer.join("\n").trim();
  if (!content) return;
  const prefix = heading ? `## ${heading}\n\n` : "";
  if (prefix.length + content.length <= MAX_CHUNK_CHARS) {
    chunks.push(`${prefix}${content}`);
    return;
  }

  // Keep the heading on every split part so locators do not collapse to the
  // document title, which previously turned fragments of long sections into
  // anonymous "directory" chunks that polluted retrieval.
  const budget = Math.max(MAX_CHUNK_CHARS - prefix.length, MAX_CHUNK_CHARS * 0.5);
  let remaining = content;
  while (remaining.length > budget) {
    let splitAt = remaining.lastIndexOf("\n", budget);
    if (splitAt < budget * 0.5) splitAt = budget;
    const piece = remaining.slice(0, splitAt).trim();
    if (piece) chunks.push(`${prefix}${piece}`);
    remaining = remaining.slice(splitAt).trim();
  }
  if (remaining) chunks.push(`${prefix}${remaining}`);
}

function chunkMarkdown(body: string): string[] {
  const chunks: string[] = [];
  let buffer: string[] = [];
  let heading = "";

  for (const line of body.split("\n")) {
    const headingMatch = line.match(/^#{1,6}\s+(.+)$/);
    if (headingMatch) {
      flushChunk(chunks, buffer, heading);
      buffer = [];
      heading = headingMatch[1].trim();
      continue;
    }
    if (!line.trim()) {
      flushChunk(chunks, buffer, heading);
      buffer = [];
      continue;
    }
    buffer.push(line);
  }
  flushChunk(chunks, buffer, heading);
  return chunks;
}

export function referenceContentQuality(chunk: ReferenceChunk): number {
  const readable = chunk.content
    .replace(/data:image\/[^;\s]+;base64,[A-Za-z0-9+/=\s]+/gi, " ")
    .replace(/!?\[[^\]]*]\([^)]*\)/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/\b[A-Za-z0-9+/=]{80,}\b/g, " ")
    .replace(/[`*_>#|[\]()-]/g, " ");
  const length = readable.replace(/^#{1,6}\s+[^\n]*$/gm, "").replace(/\s/g, "").length;
  if (length < 40) return 0;
  let score = Math.min(length, 800) / 800;
  if (/(?:^|\n)\s*(?:#+\s*)?(?:overview|introduction|about|what is|features?)\b/i.test(readable) ||
    /\b(?:is|provides?|allows?|lets?)\b.{0,80}\b(?:application|service|platform|users?|players?|skins?|textures?)\b/i.test(readable)) {
    score += 1;
  }
  if (/(?:^|\n)\s*(?:#+\s*)?(?:requirements?|install(?:ation)?|quick install|build from source|license|copyright|report bugs?)\b/i.test(readable)) {
    score -= 0.5;
  }
  return Math.max(0, score);
}

function documentTokens(chunk: Omit<ReferenceChunk, "tokens">): string[] {
  return [
    ...tokenize(chunk.title),
    ...tokenize(chunk.title),
    ...tokenize(chunk.locator),
    ...tokenize(chunk.keywords || ""),
    ...tokenize(chunk.content),
  ];
}

export function createReferenceChunks(
  documentId: string,
  title: string,
  body: string,
  metadata: Pick<ReferenceChunk, "url" | "publishedAt" | "keywords" | "lang" | "status"> = {},
): ReferenceChunk[] {
  return chunkMarkdown(body).map((content, index) => {
    const chunk = {
      id: `${documentId}-${index + 1}`,
      documentId,
      title,
      url: metadata.url,
      publishedAt: metadata.publishedAt,
      locator: content.match(/^##\s+(.+)$/m)?.[1] || title,
      content,
      keywords: metadata.keywords,
      lang: metadata.lang,
      status: metadata.status,
    };
    return { ...chunk, tokens: documentTokens(chunk) };
  });
}

function referenceSources(documentId: string, title: string, metadata: Frontmatter, body: string): ReferenceSource[] {
  const sources = new Map<string, ReferenceSource>();
  const add = (value: string, linkTitle: string, context: string) => {
    const url = safeHttpUrl(value)?.split("#")[0];
    if (!url || sources.has(url)) return;
    sources.set(url, {
      url,
      title: linkTitle,
      context,
      documentId,
      tokens: tokenize(`${title} ${linkTitle} ${context} ${url}`),
    });
  };

  add(metadata.url || "", title, `${title}\n${metadata.summary || ""}\n${metadata.tags || ""}`);
  let heading = title;
  for (const line of body.split("\n")) {
    const headingMatch = line.match(/^#{1,6}\s+(.+)$/);
    if (headingMatch) heading = headingMatch[1].trim();
    for (const match of line.matchAll(/\[([^\]]+)]\((https?:\/\/[^\s)]+)(?:\s+["'][^"']*["'])?\)/g)) {
      add(match[2], match[1].trim(), `${heading}\n${line}`);
    }
  }
  return [...sources.values()];
}

export async function loadReferenceSources(): Promise<ReferenceSource[]> {
  let files: string[];
  try {
    files = (await readdir(REFERENCE_DIR)).filter((file) => file.endsWith(".md")).sort().slice(0, MAX_FILES);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }

  const sources = new Map<string, ReferenceSource>();
  for (const file of files) {
    const raw = await readFile(path.join(REFERENCE_DIR, file), "utf8");
    if (Buffer.byteLength(raw) > MAX_FILE_BYTES) continue;
    const { metadata, body } = parseFrontmatter(raw);
    const documentId = file.replace(/\.md$/, "");
    const title = metadata.title || firstHeading(body) || documentId;
    for (const source of referenceSources(documentId, title, metadata, body)) {
      if (!sources.has(source.url)) sources.set(source.url, source);
    }
  }
  return [...sources.values()];
}

async function markdownFiles(directory: string): Promise<string[]> {
  try {
    return (await readdir(directory))
      .filter((file) => file.endsWith(".md") && !file.startsWith("_"))
      .sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

export type RootDocumentSelection = {
  files: string[];
  english: string[];
  chineseFallbacks: string[];
};

// An English source (<topic>.en.md) is canonical in both generated shards and
// root documents. A Chinese file is only a temporary translation basis and is
// kept solely when no English canonical exists for that topic.
export function selectCanonicalDocuments(files: string[]): RootDocumentSelection {
  const englishBases = new Set(
    files.filter((file) => file.endsWith(ENGLISH_SUFFIX)).map((file) => file.slice(0, -ENGLISH_SUFFIX.length)),
  );
  const selected = files.filter((file) => file.endsWith(ENGLISH_SUFFIX) ||
    !englishBases.has(file.slice(0, -".md".length)));
  return {
    files: selected,
    english: selected.filter((file) => file.endsWith(ENGLISH_SUFFIX)),
    chineseFallbacks: selected.filter((file) => !file.endsWith(ENGLISH_SUFFIX)),
  };
}

export function selectCanonicalShardFiles(files: string[]): string[] {
  return selectCanonicalDocuments(files).files;
}

function rootDocumentId(file: string): string {
  return file.endsWith(ENGLISH_SUFFIX) ? file.slice(0, -ENGLISH_SUFFIX.length) : file.slice(0, -".md".length);
}

export type ReferenceLanguageStatus = {
  rootDocuments: number;
  englishRootDocuments: number;
  chineseFallbacks: string[];
};

let languageStatus: ReferenceLanguageStatus = { rootDocuments: 0, englishRootDocuments: 0, chineseFallbacks: [] };
const reportedFallbacks = new Set<string>();

export function summarizeRootLanguages(files: string[]): ReferenceLanguageStatus {
  const selection = selectCanonicalDocuments(files);
  return {
    rootDocuments: selection.files.length,
    englishRootDocuments: selection.english.length,
    chineseFallbacks: selection.chineseFallbacks.map(rootDocumentId),
  };
}

export function getReferenceLanguageStatus(): ReferenceLanguageStatus {
  return languageStatus;
}

function selectRootDocuments(files: string[]): RootDocumentSelection {
  const selection = selectCanonicalDocuments(files);
  languageStatus = summarizeRootLanguages(files);
  for (const documentId of languageStatus.chineseFallbacks) {
    if (reportedFallbacks.has(documentId)) continue;
    reportedFallbacks.add(documentId);
    console.info(`[references] 回落中文资料：${documentId} 尚无英文正本`);
  }
  return selection;
}

async function corpusFiles(): Promise<Array<{ relativePath: string; documentId: string }>> {
  const curated = selectRootDocuments(await markdownFiles(REFERENCE_DIR)).files;
  const generated = selectCanonicalShardFiles(await markdownFiles(GENERATED_DIR));
  const pinned = generated.filter((file) => PINNED_GENERATED_FILES.has(file));
  const stack = generated.filter((file) => file.endsWith(".stack.md") && !PINNED_GENERATED_FILES.has(file));
  const rest = generated.filter((file) => !file.endsWith(".stack.md") && !PINNED_GENERATED_FILES.has(file));
  // Stack shards are small, factual evidence for "what is it built with" questions.
  // Keep them outside the general file budget so projects later in the alphabet
  // do not silently lose their stack facts.
  const curatedFiles = curated.map((file) => ({ relativePath: file, documentId: rootDocumentId(file) }));
  const generatedFiles = rest
    .slice(0, Math.max(MAX_FILES - curatedFiles.length, 0))
    .map((file) => ({
      relativePath: path.join("generated", file),
      documentId: `generated-${file.replace(/\.md$/, "")}`,
    }));
  const stackFiles = stack.map((file) => ({
    relativePath: path.join("generated", file),
    documentId: `generated-${file.replace(/\.md$/, "")}`,
  }));
  const pinnedFiles = pinned.map((file) => ({
    relativePath: path.join("generated", file),
    documentId: `generated-${file.replace(/\.md$/, "")}`,
  }));
  return [...curatedFiles.slice(0, MAX_FILES), ...generatedFiles, ...stackFiles, ...pinnedFiles];
}

export async function loadReferenceCorpus(): Promise<ReferenceChunk[]> {
  const files = await corpusFiles();

  const corpus: ReferenceChunk[] = [];
  for (const { relativePath, documentId } of files) {
    const filePath = path.join(REFERENCE_DIR, relativePath);
    const raw = await readFile(filePath, "utf8");
    if (Buffer.byteLength(raw) > MAX_FILE_BYTES) continue;
    const { metadata, body } = parseFrontmatter(raw);
    const title = metadata.title || firstHeading(body) || documentId;
    const keywords = [metadata.summary, metadata.tags].filter(Boolean).join(" ");
    corpus.push(...createReferenceChunks(documentId, title, body, {
      url: safeHttpUrl(metadata.url),
      publishedAt: metadata.publishedAt,
      keywords,
      lang: metadata.lang,
      status: metadata.status,
    }));
  }
  return corpus;
}
