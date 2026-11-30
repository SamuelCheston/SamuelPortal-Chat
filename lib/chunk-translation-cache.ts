import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ReferenceChunk } from "@/lib/types";
import type { ModelApiConfig } from "@/lib/types";

const CACHE_VERSION = 1;
const MAX_ENTRIES = 2_000;
const TRANSLATION_TIMEOUT_MS = 30_000;
const TRANSLATION_MAX_OUTPUT_TOKENS = 2_000;

type TranslationRecord = {
  version: number;
  hash: string;
  storedAt: number;
  translation: string;
};

type TranslationStats = {
  hits: number;
  misses: number;
  writes: number;
  failures: number;
};

export type ChunkTranslationCacheHealth = TranslationStats & {
  enabled: boolean;
  inFlight: number;
};

export function isChunkTranslationEnabled(): boolean {
  // Default on: the point of this feature is unattended pretranslation. Set
  // CHUNK_TRANSLATION=false to opt out entirely. Mock mode never calls a model.
  return process.env.CHUNK_TRANSLATION !== "false" && process.env.MOCK_MODEL !== "true";
}

export class ChunkTranslationCache {
  readonly stats: TranslationStats = { hits: 0, misses: 0, writes: 0, failures: 0 };

  constructor(private readonly directory: string) {}

  key(content: string): string {
    return createHash("sha256").update(content).digest("hex");
  }

  private fileFor(key: string): string {
    return path.join(this.directory, `${key}.json`);
  }

  async get(content: string): Promise<string | undefined> {
    const key = this.key(content);
    try {
      const record = JSON.parse(await readFile(this.fileFor(key), "utf8")) as TranslationRecord;
      if (record.version !== CACHE_VERSION || record.hash !== key || typeof record.translation !== "string") {
        this.stats.misses += 1;
        return undefined;
      }
      this.stats.hits += 1;
      return record.translation;
    } catch {
      this.stats.misses += 1;
      return undefined;
    }
  }

  async set(content: string, translation: string): Promise<void> {
    const key = this.key(content);
    const file = this.fileFor(key);
    const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
    try {
      await mkdir(this.directory, { recursive: true });
      const record: TranslationRecord = {
        version: CACHE_VERSION,
        hash: key,
        storedAt: Date.now(),
        translation,
      };
      await writeFile(temporary, JSON.stringify(record), { encoding: "utf8", mode: 0o600 });
      await rename(temporary, file);
      this.stats.writes += 1;
      await this.prune();
    } catch {
      await unlink(temporary).catch(() => undefined);
    }
  }

  async has(content: string): Promise<boolean> {
    try {
      const key = this.key(content);
      const record = JSON.parse(await readFile(this.fileFor(key), "utf8")) as TranslationRecord;
      return record.version === CACHE_VERSION && record.hash === key && typeof record.translation === "string";
    } catch {
      return false;
    }
  }

  recordFailure(): void {
    this.stats.failures += 1;
  }

  private async prune(): Promise<void> {
    try {
      const files = (await readdir(this.directory)).filter((file) => file.endsWith(".json") && !file.startsWith("."));
      if (files.length <= MAX_ENTRIES) return;
      const excess = files.length - MAX_ENTRIES;
      await Promise.all(files.slice(0, excess).map((file) => unlink(this.fileFor(file.replace(/\.json$/, ""))).catch(() => undefined)));
    } catch {
      return;
    }
  }
}

export const TRANSLATION_CACHE_DIR = path.join(process.cwd(), ".cache", "chunk-translations");

export const chunkTranslationCache = new ChunkTranslationCache(TRANSLATION_CACHE_DIR);

export type TranslationPrewarmStats = {
  at: string;
  considered: number;
  cached: number;
  translated: number;
  failed: number;
  calls: number;
  totalMs: number;
  avgMs: number;
  hitRate: number;
  limit: number;
};

// Written by scripts/prewarm-translations.mjs so /api/health can expose the
// cost ledger of the last unattended prewarm run.
export async function getTranslationPrewarmStats(): Promise<TranslationPrewarmStats | null> {
  try {
    const raw = await readFile(path.join(TRANSLATION_CACHE_DIR, ".prewarm.json"), "utf8");
    const stats = JSON.parse(raw) as TranslationPrewarmStats;
    return typeof stats?.at === "string" ? stats : null;
  } catch {
    return null;
  }
}

export type ChunkTranslator = (content: string) => Promise<string>;

export function isTranslatableChunk(chunk: ReferenceChunk): boolean {
  return chunk.lang !== "zh" && chunk.status !== "needs-translation";
}

// Awaited translation primitive: cache hit returns immediately, a miss calls
// the translator once and stores the result. Failures stay non-fatal.
export async function translateChunkContent(
  content: string,
  translate: ChunkTranslator,
  cache: ChunkTranslationCache = chunkTranslationCache,
): Promise<{ translation: string; cached: boolean } | undefined> {
  const cached = await cache.get(content);
  if (cached) return { translation: cached, cached: true };
  try {
    const translation = (await translate(content)).trim();
    if (!translation) throw new Error("EMPTY_TRANSLATION");
    await cache.set(content, translation);
    return { translation, cached: false };
  } catch {
    cache.recordFailure();
    return undefined;
  }
}

export async function modelChunkTranslator(
  options: { modelConfig?: ModelApiConfig } = {},
): Promise<ChunkTranslator> {
  const [{ generateText }, { getModel }] = await Promise.all([
    import("ai"),
    import("@/lib/model"),
  ]);
  const model = getModel(options.modelConfig);
  return async (content: string) => {
    const result = await generateText({
      model,
      system: "Translate the reference excerpt into Simplified Chinese for a portal visitor. Keep headings, code blocks, identifiers, repository names, product names, URLs and version numbers unchanged. Output only the translation.",
      prompt: content,
      temperature: 0,
      maxOutputTokens: TRANSLATION_MAX_OUTPUT_TOKENS,
      abortSignal: AbortSignal.timeout(TRANSLATION_TIMEOUT_MS),
    });
    return result.text.trim();
  };
}

const inFlightTranslations = new Map<string, Promise<void>>();

// Fire-and-forget translation: the current answer uses the English original,
// the cached Chinese version is picked up next time. Deduplicated per content
// hash so concurrent requests do not pay for the same chunk twice.
export function scheduleChunkTranslation(
  content: string,
  translate: () => Promise<ChunkTranslator>,
  cache: ChunkTranslationCache = chunkTranslationCache,
): void {
  const key = cache.key(content);
  if (inFlightTranslations.has(key)) return;
  const task = (async () => {
    try {
      await translateChunkContent(content, await translate(), cache);
    } catch {
      cache.recordFailure();
    }
  })().finally(() => {
    inFlightTranslations.delete(key);
  });
  inFlightTranslations.set(key, task);
  void task;
}

export type TranslateChunksOptions = {
  cache?: ChunkTranslationCache;
  translate?: ChunkTranslator;
  modelConfig?: ModelApiConfig;
};

// Visitor-facing projection of retrieved chunks. Retrieval and ranking always
// consume the English originals; only the text handed to the answer model is
// replaced, and only when a cached translation already exists. Misses are
// translated in the background and never delay this request.
export async function translateChunksForVisitor(
  chunks: ReferenceChunk[],
  options: TranslateChunksOptions = {},
): Promise<ReferenceChunk[]> {
  if (!isChunkTranslationEnabled()) return chunks;
  const cache = options.cache ?? chunkTranslationCache;
  const cached = await Promise.all(chunks.map((chunk) =>
    isTranslatableChunk(chunk) ? cache.get(chunk.content) : Promise.resolve(undefined)));
  const translated = chunks.map((chunk, index) =>
    cached[index] ? { ...chunk, content: cached[index] as string } : chunk);

  let translatorPromise: Promise<ChunkTranslator> | undefined;
  const requestTranslator = () => {
    if (options.translate) return Promise.resolve(options.translate);
    translatorPromise ??= modelChunkTranslator({ modelConfig: options.modelConfig });
    return translatorPromise;
  };
  for (let index = 0; index < chunks.length; index += 1) {
    if (!isTranslatableChunk(chunks[index]) || cached[index]) continue;
    scheduleChunkTranslation(chunks[index].content, requestTranslator, cache);
  }

  return translated;
}

export function getChunkTranslationCacheHealth(): ChunkTranslationCacheHealth {
  return {
    ...chunkTranslationCache.stats,
    enabled: isChunkTranslationEnabled(),
    inFlight: inFlightTranslations.size,
  };
}
