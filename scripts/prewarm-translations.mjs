#!/usr/bin/env node
/**
 * 译文块预热：按 chunk 内容哈希把英文 canonical 片段预先翻译成中文，写入
 * .cache/chunk-translations/<sha256>.json。与 lib/chunk-translation-cache.ts 共用同一
 * 缓存格式，检索层永远只读英文原文，缓存只服务访客侧译文。
 *
 * - 默认每次最多新增 TRANSLATION_PREWARM_LIMIT（默认 50）个译文，跑不完下次继续；
 * - 失败的 chunk 不写缓存，下次自然重试；
 * - 退出码只在有失败时置 1，但调用方（sync-references.mjs）不等待、不因此中断同步。
 */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REFERENCE_DIR = path.join(ROOT, "content", "references");
const GENERATED_DIR = path.join(REFERENCE_DIR, "generated");
const CACHE_DIR = path.resolve(process.env.TRANSLATION_CACHE_DIR || path.join(ROOT, ".cache", "chunk-translations"));
const STATS_PATH = path.join(CACHE_DIR, ".prewarm.json");
const ENGLISH_SUFFIX = ".en.md";
const MAX_CHUNK_CHARS = 1_200;
const CACHE_VERSION = 1;
const FETCH_TIMEOUT_MS = 45_000;

const LIMIT = clamp(Number(process.env.TRANSLATION_PREWARM_LIMIT || 50), 1, 500);
const SYSTEM_PROMPT = "Translate the reference excerpt into Simplified Chinese for a portal visitor. Keep headings, code blocks, identifiers, repository names, product names, URLs and version numbers unchanged. Output only the translation.";

function clamp(value, minimum, maximum) {
  if (!Number.isFinite(value)) return minimum;
  return Math.min(maximum, Math.max(minimum, Math.floor(value)));
}

function log(message) {
  console.info(`[prewarm-translations] ${message}`);
}

function parseFrontmatter(raw) {
  if (!raw.startsWith("---\n")) return { metadata: {}, body: raw };
  const end = raw.indexOf("\n---", 4);
  if (end === -1) return { metadata: {}, body: raw };
  const metadata = {};
  for (const line of raw.slice(4, end).split("\n")) {
    const separator = line.indexOf(":");
    if (separator === -1) continue;
    const key = line.slice(0, separator).trim();
    const value = line.slice(separator + 1).trim().replace(/^['"]|['"]$/g, "");
    if (key === "title" || key === "lang" || key === "status") metadata[key] = value;
  }
  return { metadata, body: raw.slice(end + 4).replace(/^\n/, "") };
}

function firstHeading(body) {
  return body.split("\n").find((line) => /^#\s+\S/.test(line))?.replace(/^#\s+/, "").trim();
}

function flushChunk(chunks, buffer, heading) {
  const content = buffer.join("\n").trim();
  if (!content) return;
  const prefix = heading ? `## ${heading}\n\n` : "";
  if (prefix.length + content.length <= MAX_CHUNK_CHARS) {
    chunks.push(`${prefix}${content}`);
    return;
  }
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

// Keep identical to chunkMarkdown()/createReferenceChunks() in lib/references.ts,
// otherwise the content hash will not match the runtime cache key.
function chunkMarkdown(body) {
  const chunks = [];
  let buffer = [];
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

async function markdownFiles(directory) {
  try {
    return (await readdir(directory)).filter((file) => file.endsWith(".md") && !file.startsWith("_")).sort();
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
}

function canonicalFiles(files) {
  const englishBases = new Set(
    files.filter((file) => file.endsWith(ENGLISH_SUFFIX)).map((file) => file.slice(0, -ENGLISH_SUFFIX.length)),
  );
  return files.filter((file) => file.endsWith(ENGLISH_SUFFIX) || !englishBases.has(file.slice(0, -".md".length)));
}

async function corpusChunks() {
  const curated = canonicalFiles(await markdownFiles(REFERENCE_DIR));
  const generated = canonicalFiles(await markdownFiles(GENERATED_DIR));
  const stack = generated.filter((file) => file.endsWith(".stack.md"));
  const rest = generated.filter((file) => !file.endsWith(".stack.md"));
  const files = [
    ...curated.map((file) => path.join(REFERENCE_DIR, file)),
    ...rest.map((file) => path.join(GENERATED_DIR, file)),
    ...stack.map((file) => path.join(GENERATED_DIR, file)),
  ];
  const chunks = [];
  for (const filePath of files) {
    const raw = await readFile(filePath, "utf8");
    const { metadata, body } = parseFrontmatter(raw);
    if (metadata.status === "needs-translation" || metadata.lang === "zh") continue;
    const title = metadata.title || firstHeading(body) || path.basename(filePath);
    for (const content of chunkMarkdown(body)) chunks.push({ title, content });
  }
  return chunks;
}

function cachePath(content) {
  return path.join(CACHE_DIR, `${createHash("sha256").update(content).digest("hex")}.json`);
}

async function readCached(content) {
  try {
    const record = JSON.parse(await readFile(cachePath(content), "utf8"));
    return record?.version === CACHE_VERSION && typeof record.translation === "string" && record.translation.trim()
      ? record.translation
      : undefined;
  } catch {
    return undefined;
  }
}

async function writeCached(content, translation) {
  const key = createHash("sha256").update(content).digest("hex");
  const file = cachePath(content);
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  await mkdir(CACHE_DIR, { recursive: true });
  await writeFile(temporary, JSON.stringify({
    version: CACHE_VERSION,
    hash: key,
    storedAt: Date.now(),
    translation,
  }), { encoding: "utf8", mode: 0o600 });
  await rename(temporary, file);
}

async function translate(content, config) {
  const startedAt = Date.now();
  try {
    const response = await fetch(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: config.model,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content },
        ],
        temperature: 0,
        max_tokens: 2_000,
      }),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const text = data?.choices?.[0]?.message?.content;
    if (typeof text !== "string" || !text.trim()) throw new Error("EMPTY_TRANSLATION");
    return { translation: text.trim(), elapsedMs: Date.now() - startedAt };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error), elapsedMs: Date.now() - startedAt };
  }
}

function modelConfig() {
  const apiKey = process.env.OPENAI_API_KEY?.trim() || "";
  const baseUrl = (process.env.OPENAI_BASE_URL?.trim() || "https://api.openai.com/v1").replace(/\/$/, "");
  if (!apiKey && baseUrl === "https://api.openai.com/v1") return undefined;
  return { apiKey, baseUrl, model: process.env.OPENAI_MODEL?.trim() || "gpt-4o-mini" };
}

async function main() {
  if (process.env.CHUNK_TRANSLATION === "false") {
    log("skipped: CHUNK_TRANSLATION=false");
    return;
  }
  if (process.env.MOCK_MODEL === "true") {
    log("skipped: MOCK_MODEL=true");
    return;
  }
  const config = modelConfig();
  if (!config) {
    log("skipped: OPENAI_API_KEY is not configured");
    return;
  }

  const chunks = await corpusChunks();
  const stats = {
    at: new Date().toISOString(),
    considered: 0,
    cached: 0,
    translated: 0,
    failed: 0,
    calls: 0,
    totalMs: 0,
    avgMs: 0,
    hitRate: 0,
    limit: LIMIT,
  };

  log(`start: ${chunks.length} canonical chunks, limit ${LIMIT}, model ${config.model}`);
  for (const chunk of chunks) {
    if (stats.translated >= LIMIT) break;
    stats.considered += 1;
    if (await readCached(chunk.content)) {
      stats.cached += 1;
      continue;
    }
    stats.calls += 1;
    const result = await translate(chunk.content, config);
    stats.totalMs += result.elapsedMs;
    if (result.translation) {
      try {
        await writeCached(chunk.content, result.translation);
        stats.translated += 1;
      } catch (error) {
        stats.failed += 1;
        log(`write failed for ${chunk.title}: ${error instanceof Error ? error.message : String(error)}`);
      }
    } else {
      stats.failed += 1;
      log(`translate failed for ${chunk.title}: ${result.error}`);
    }
  }

  stats.avgMs = stats.calls > 0 ? Math.round(stats.totalMs / stats.calls) : 0;
  stats.hitRate = stats.considered > 0 ? Number((stats.cached / stats.considered).toFixed(4)) : 0;
  await mkdir(CACHE_DIR, { recursive: true });
  await writeFile(STATS_PATH, `${JSON.stringify(stats, null, 2)}\n`, "utf8");
  log(`done: considered=${stats.considered} cached=${stats.cached} translated=${stats.translated} failed=${stats.failed} calls=${stats.calls} avgMs=${stats.avgMs} hitRate=${stats.hitRate}`);
  if (stats.failed > 0) process.exitCode = 1;
}

export { chunkMarkdown, parseFrontmatter };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    log(`aborted: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
