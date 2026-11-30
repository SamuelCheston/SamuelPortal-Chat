import { describe, expect, it, vi } from "vitest";
import {
  getReferenceLanguageStatus,
  loadReferenceCorpus,
  selectCanonicalDocuments,
  selectCanonicalShardFiles,
  summarizeRootLanguages,
} from "@/lib/references";

vi.mock("server-only", () => ({}));

describe("generated reference shards", () => {
  it("prefers the English translation over the Chinese source shard", () => {
    expect(selectCanonicalShardFiles([
      "scribe.build.md",
      "silo40.readme.en.md",
      "silo40.readme.md",
    ])).toEqual(["scribe.build.md", "silo40.readme.en.md"]);
  });

  it("falls back to the Chinese shard when no translation exists", () => {
    expect(selectCanonicalShardFiles(["silo40.docs.md", "scribe.api.md"])).toEqual(["silo40.docs.md", "scribe.api.md"]);
  });
});

describe("root reference language", () => {
  it("takes the English source for root documents", () => {
    expect(selectCanonicalDocuments([
      "projects.md",
      "projects.en.md",
      "welcome.md",
      "welcome.en.md",
      "portal.en.md",
    ])).toEqual({
      files: ["projects.en.md", "welcome.en.md", "portal.en.md"],
      english: ["projects.en.md", "welcome.en.md", "portal.en.md"],
      chineseFallbacks: [],
    });
  });

  it("falls back to the Chinese document and records it when no English source exists", () => {
    expect(selectCanonicalDocuments(["history.md", "history.en.md", "legacy.md"])).toEqual({
      files: ["history.en.md", "legacy.md"],
      english: ["history.en.md"],
      chineseFallbacks: ["legacy.md"],
    });
    expect(summarizeRootLanguages(["history.md", "history.en.md", "legacy.md"])).toEqual({
      rootDocuments: 2,
      englishRootDocuments: 1,
      chineseFallbacks: ["legacy"],
    });
  });

  it("loads every root document from its English canonical and reports language status", async () => {
    const corpus = await loadReferenceCorpus();
    for (const documentId of ["projects", "ecosystems", "history", "welcome", "project-further", "portal"]) {
      const chunks = corpus.filter((chunk) => chunk.documentId === documentId);
      expect(chunks.length).toBeGreaterThan(0);
      expect(chunks.every((chunk) => chunk.lang === "en")).toBe(true);
    }
    expect(getReferenceLanguageStatus()).toEqual({
      rootDocuments: 6,
      englishRootDocuments: 6,
      chineseFallbacks: [],
    });
  });

  it("treats the English source as authoritative when the Chinese text conflicts", async () => {
    const corpus = await loadReferenceCorpus();
    const timeline = corpus.find((chunk) => chunk.documentId === "history" && chunk.locator === "Armorial rename timeline");
    expect(timeline?.content).toContain("service split, not a rename");
    expect(timeline?.content).not.toContain("服务拆分");
    expect(corpus.some((chunk) => chunk.documentId === "history" && chunk.content.includes("服务拆分"))).toBe(false);
  });
});
