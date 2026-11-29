import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

const CACHE_VERSION = 1;
const MAX_CACHE_FILES = 512;

type CacheRecord<T> = {
  version: number;
  storedAt: number;
  expiresAt: number;
  value: T;
};

export class ReferenceCache {
  constructor(private readonly directory: string) {}

  private fileFor(key: string): string {
    const digest = createHash("sha256").update(key).digest("hex");
    return path.join(this.directory, `${digest}.json`);
  }

  async get<T>(key: string, maxAgeMs = Number.POSITIVE_INFINITY): Promise<T | undefined> {
    try {
      const record = JSON.parse(await readFile(this.fileFor(key), "utf8")) as CacheRecord<T>;
      const now = Date.now();
      if (record.version !== CACHE_VERSION || now >= record.expiresAt || now - record.storedAt > maxAgeMs) {
        return undefined;
      }
      return record.value;
    } catch {
      return undefined;
    }
  }

  async set<T>(key: string, value: T, ttlMs: number): Promise<void> {
    const file = this.fileFor(key);
    const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
    try {
      await mkdir(this.directory, { recursive: true });
      const storedAt = Date.now();
      const record: CacheRecord<T> = {
        version: CACHE_VERSION,
        storedAt,
        expiresAt: storedAt + ttlMs,
        value,
      };
      await writeFile(temporary, JSON.stringify(record), { encoding: "utf8", mode: 0o600 });
      await rename(temporary, file);
      await this.prune();
    } catch {
      await unlink(temporary).catch(() => undefined);
    }
  }

  private async prune(): Promise<void> {
    try {
      const files = (await readdir(this.directory)).filter((file) => file.endsWith(".json"));
      if (files.length <= MAX_CACHE_FILES) return;
      const entries = await Promise.all(files.map(async (file) => {
        const filePath = path.join(this.directory, file);
        try {
          return { filePath, modifiedAt: (await stat(filePath)).mtimeMs };
        } catch {
          return { filePath, modifiedAt: 0 };
        }
      }));
      entries.sort((a, b) => a.modifiedAt - b.modifiedAt);
      await Promise.all(entries.slice(0, files.length - MAX_CACHE_FILES).map(({ filePath }) => unlink(filePath).catch(() => undefined)));
    } catch {
      return;
    }
  }
}

export const githubReferenceCache = new ReferenceCache(path.join(process.cwd(), ".cache", "github-references"));
export const referenceAgentCache = new ReferenceCache(path.join(process.cwd(), ".cache", "reference-agent"));
