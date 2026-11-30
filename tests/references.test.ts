import { describe, expect, it, vi } from "vitest";
import { selectCanonicalShardFiles } from "@/lib/references";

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
