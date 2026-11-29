import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReferenceCache } from "@/lib/reference-cache";

vi.mock("server-only", () => ({}));

let directory: string;
let cache: ReferenceCache;

beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "portal-cache-test-"));
  cache = new ReferenceCache(directory);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(directory, { recursive: true, force: true });
});

describe("ReferenceCache", () => {
  it("expires entries after their TTL", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000);
    await cache.set("key", ["value"], 500);
    now.mockReturnValue(1_499);
    expect(await cache.get("key")).toEqual(["value"]);
    now.mockReturnValue(1_500);
    expect(await cache.get("key")).toBeUndefined();
  });

  it("supports a stricter freshness boundary without deleting the stored entry", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000);
    await cache.set("key", ["value"], 10_000);
    now.mockReturnValue(5_000);
    expect(await cache.get("key", 3_000)).toBeUndefined();
    expect(await cache.get("key", 5_000)).toEqual(["value"]);
  });

  it("ignores corrupted cache files", async () => {
    await cache.set("key", ["value"], 10_000);
    const [file] = await readdir(directory);
    await writeFile(path.join(directory, file), "{not-json", "utf8");
    expect(await cache.get("key")).toBeUndefined();
  });

  it("hashes keys and does not persist raw questions", async () => {
    await cache.set("raw user question", ["public evidence"], 10_000);
    const files = await readdir(directory);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^[a-f0-9]{64}\.json$/);
    const contents = await readFile(path.join(directory, files[0]), "utf8");
    expect(contents).toContain("public evidence");
    expect(contents).not.toContain("raw user question");
  });
});
