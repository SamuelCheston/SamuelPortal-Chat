import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ChunkTranslationCache,
  translateChunkContent,
  translateChunksForVisitor,
} from "@/lib/chunk-translation-cache";
import { createReferenceChunks } from "@/lib/references";
import { getPendingBackgroundTranslationCount, runInteractiveResearch } from "@/lib/research-model-queue";
import { tokenize } from "@/lib/text";
import type { ReferenceChunk } from "@/lib/types";
// @ts-expect-error - 预热脚本是独立 ESM 脚本，没有类型声明
import { chunkMarkdown, parseFrontmatter } from "../scripts/prewarm-translations.mjs";

vi.mock("server-only", () => ({}));

let directory: string;
let cache: ChunkTranslationCache;

beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "portal-translation-test-"));
  cache = new ChunkTranslationCache(directory);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

function chunk(content: string): ReferenceChunk {
  return {
    id: "chunk-1",
    documentId: "generated-demo.readme.en",
    title: "Demo README",
    locator: "Overview",
    content,
    lang: "en",
    status: "canonical",
    tokens: tokenize(content),
  };
}

describe("chunk translation cache", () => {
  it("translates once and reuses the cached translation", async () => {
    const translate = vi.fn(async () => "中文译文");
    const first = await translateChunkContent("English source", translate, cache);
    const second = await translateChunkContent("English source", translate, cache);

    expect(translate).toHaveBeenCalledTimes(1);
    expect(first).toEqual({ translation: "中文译文", cached: false });
    expect(second).toEqual({ translation: "中文译文", cached: true });
    expect(cache.stats).toMatchObject({ misses: 1, hits: 1, writes: 1 });
  });

  it("invalidates the old translation when the English source changes", async () => {
    const translate = vi.fn(async (content: string) => `译文:${content}`);
    await translateChunkContent("English source v1", translate, cache);
    const changed = await translateChunkContent("English source v2", translate, cache);

    expect(translate).toHaveBeenCalledTimes(2);
    expect(changed?.translation).toBe("译文:English source v2");
    expect(await cache.get("English source v1")).toBe("译文:English source v1");
    expect(await cache.get("English source v2")).toBe("译文:English source v2");
  });

  it("degrades to the English original when translation fails", async () => {
    const chunkValue = chunk("English source");
    const failing = vi.fn(async () => {
      throw new Error("model down");
    });
    const result = await translateChunksForVisitor([chunkValue], { cache, translate: failing });
    await vi.waitFor(() => expect(failing).toHaveBeenCalled());
    await vi.waitFor(() => expect(cache.stats.failures).toBe(1));

    expect(result[0].content).toBe("English source");
    expect(chunkValue.content).toBe("English source");
    expect(await cache.get("English source")).toBeUndefined();
  });

  it("uses cached translations without waiting for the model", async () => {
    await cache.set("English source", "已缓存译文");
    const translate = vi.fn(async () => "未使用");
    const result = await translateChunksForVisitor([chunk("English source")], { cache, translate });

    expect(result[0].content).toBe("已缓存译文");
    expect(result[0].tokens).toEqual(tokenize("English source"));
    expect(translate).not.toHaveBeenCalled();
  });

  it("schedules a miss in the background instead of delaying the request", async () => {
    let release: (value: string) => void = () => undefined;
    const translate = vi.fn(() => new Promise<string>((resolve) => {
      release = resolve;
    }));
    const source = chunk("English source");

    const startedAt = Date.now();
    const result = await translateChunksForVisitor([source], { cache, translate });
    const elapsed = Date.now() - startedAt;

    expect(elapsed).toBeLessThan(1_000);
    expect(result[0].content).toBe("English source");
    await vi.waitFor(() => expect(translate).toHaveBeenCalledTimes(1));

    release("后台译文");
    await vi.waitFor(async () => expect(await cache.get("English source")).toBe("后台译文"));
  });

  it("queues each miss once and lets interactive research finish before starting the next translation", async () => {
    const first = Promise.withResolvers<string>();
    const research = Promise.withResolvers<void>();
    const translator = vi.fn(async (content: string) =>
      content === "First reference" ? first.promise : "第二段译文");
    const chunks = [chunk("First reference"), chunk("Second reference")];

    await translateChunksForVisitor(chunks, { cache, translate: translator });
    await translateChunksForVisitor(chunks, { cache, translate: translator });
    await vi.waitFor(() => expect(translator).toHaveBeenCalledExactlyOnceWith("First reference"));

    const pendingResearch = runInteractiveResearch(() => research.promise);
    try {
      first.resolve("第一段译文");
      await vi.waitFor(() => expect(getPendingBackgroundTranslationCount()).toBe(1));
      expect(await cache.get("First reference")).toBe("第一段译文");
      expect(translator).toHaveBeenCalledTimes(1);
    } finally {
      research.resolve();
      await pendingResearch;
    }
    await vi.waitFor(async () => expect(await cache.get("Second reference")).toBe("第二段译文"));
    expect(translator.mock.calls).toEqual([["First reference"], ["Second reference"]]);
    await vi.waitFor(() => expect(getPendingBackgroundTranslationCount()).toBe(0));
  });

  it("skips translation when CHUNK_TRANSLATION=false", async () => {
    vi.stubEnv("CHUNK_TRANSLATION", "false");
    const translate = vi.fn(async () => "未使用");
    const result = await translateChunksForVisitor([chunk("English source")], { cache, translate });
    expect(result[0].content).toBe("English source");
    expect(translate).not.toHaveBeenCalled();
  });

  it("does not translate Chinese fallback chunks", async () => {
    const translate = vi.fn(async () => "未使用");
    const source = { ...chunk("中文原始资料"), lang: "zh", status: "needs-translation" };
    const result = await translateChunksForVisitor([source], { cache, translate });
    expect(result[0].content).toBe("中文原始资料");
    expect(translate).not.toHaveBeenCalled();
  });
});

describe("prewarm chunking parity", () => {
  it("produces the same content hashes as the runtime corpus chunker", () => {
    const raw = [
      "---",
      "title: Demo",
      "lang: en",
      "---",
      "",
      "# Demo",
      "",
      "Intro line",
      "",
      "## Section",
      "",
      "Body text",
    ].join("\n");
    const { body } = parseFrontmatter(raw);
    const runtime = createReferenceChunks("demo", "Demo", body, { lang: "en" }).map(({ content }) => content);
    expect(chunkMarkdown(body)).toEqual(runtime);
  });
});
