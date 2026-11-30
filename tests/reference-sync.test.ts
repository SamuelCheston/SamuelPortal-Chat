import { describe, expect, it } from "vitest";
// @ts-expect-error - 同步脚本是独立 ESM 脚本，没有类型声明
import { applyTranslationState, buildStackDocument, buildTopicDocument, buildTranslationQueue, cleanReadme, isEnglishDominant, isFreshShard, readableLength, selectTopicFiles, shardFileName, summarizeManifest, translatedShardFileName, translationEntries, truncateAtSentenceBoundary } from "../scripts/sync-references.mjs";

const project = {
  name: "Armorial-Core",
  displayName: "Armorial-Core（原 HRPAuth）",
  repository: "https://github.com/CoreMatch/Armorial-Core",
};

const metadata = {
  fullName: "CoreMatch/Armorial-Core",
  description: "Identity and OAuth2 core",
  topics: ["identity", "oauth2"],
  pushedAt: "2026-11-29T12:00:00Z",
  defaultBranch: "main",
};

const documentArgs = {
  project,
  metadata,
  fetchedAt: "2026-11-30T01:02:03.000Z",
  owner: "CoreMatch",
  repo: "Armorial-Core",
};

describe("reference sync", () => {
  it("removes badges, contributing and license sections", () => {
    const readme = [
      "# Armorial-Core",
      "",
      "[![Build](https://img.shields.io/badge/build-passing-green)](https://github.com/CoreMatch/Armorial-Core/actions)",
      "",
      "Armorial Core provides shared identity, token and service registration for the ecosystem.",
      "",
      "## Contributing",
      "",
      "Please open an issue before sending a pull request.",
      "",
      "## License",
      "",
      "Licensed under the MIT License.",
      "",
      "## Usage",
      "",
      "Register a service and request a token from the core API.",
    ].join("\n");
    const cleaned = cleanReadme(readme);
    expect(cleaned).toContain("Armorial Core provides shared identity");
    expect(cleaned).toContain("## Usage");
    expect(cleaned).not.toContain("shields.io");
    expect(cleaned).not.toContain("Contributing");
    expect(cleaned).not.toContain("MIT License");
    expect(readableLength(cleaned)).toBeGreaterThan(40);
  });

  it("splits repository files into project-by-topic shards", () => {
    const paths = [
      "README.md",
      "package.json",
      "LICENSE",
      "docs/README.md",
      "docs/guide.md",
      "docs/adr/ADR-0001.md",
      "openapi.yaml",
      "CONTRIBUTING.md",
    ];
    expect(selectTopicFiles("readme", paths)).toEqual(["README.md"]);
    expect(selectTopicFiles("docs", paths)).toEqual(["docs/README.md", "docs/guide.md"]);
    expect(selectTopicFiles("build", paths)).toEqual(["package.json"]);
    expect(selectTopicFiles("license", paths)).toEqual(["LICENSE"]);
    expect(selectTopicFiles("api", paths)).toEqual(["openapi.yaml", "docs/adr/ADR-0001.md"]);
    expect(shardFileName(project.name, "readme")).toBe("armorial-core.readme.md");
    expect(shardFileName(project.name, "docs")).not.toContain(".en.md");
  });

  it("marks English sources as canonical", () => {
    const built = buildTopicDocument({
      ...documentArgs,
      topic: "readme",
      files: [{ path: "README.md", text: "# Armorial-Core\n\nArmorial Core provides shared identity and token services for every connected application." }],
    });
    expect(built.document).toContain("lang: en");
    expect(built.document).toContain("status: canonical");
    expect(built.document).toContain("topic: readme");
    expect(built.document).toContain("url: https://github.com/CoreMatch/Armorial-Core/blob/main/README.md");
    expect(built.document).toContain("fetchedAt: 2026-11-30T01:02:03.000Z");
    expect(built.document).toContain("Topics: identity, oauth2");
    expect(built.lang).toBe("en");
    expect(built.contentStatus).toBe("canonical");
  });

  it("keeps Chinese sources and marks them for translation", () => {
    const built = buildTopicDocument({
      ...documentArgs,
      project: { ...project, name: "Silo40", displayName: "Silo40" },
      topic: "readme",
      files: [{ path: "README.md", text: "# Silo40\n\n这是中文 README，说明本地启动方式、部署步骤和公开访问地址。这是中文 README，说明本地启动方式、部署步骤和公开访问地址。" }],
    });
    expect(built.lang).toBe("zh");
    expect(built.contentStatus).toBe("needs-translation");
    expect(built.document).toContain("lang: zh");
    expect(built.document).toContain("status: needs-translation");
  });

  it("keeps build manifests without applying prose language checks", () => {
    const built = buildTopicDocument({
      ...documentArgs,
      topic: "build",
      files: [{ path: "package.json", text: '{"name":"armorial-core","private":true}' }],
    });
    expect(built.document).toContain("topic: build");
    expect(built.document).toContain('"name":"armorial-core"');
    expect(isEnglishDominant('{"name":"armorial-core"}')).toBe(true);
  });

  it("rejects an empty body instead of producing a shard", () => {
    expect(() => buildTopicDocument({
      ...documentArgs,
      topic: "readme",
      files: [{ path: "README.md", text: "## License\n\nMIT" }],
    })).toThrow("body empty after cleaning");
  });

  it("truncates long sources on a sentence boundary and marks the cut", () => {
    const line = "这是一行较长的中文说明，用于验证按句末标点截断，而不是从句子中间直接切断。";
    const text = Array.from({ length: 600 }, (_, index) => `${index} ${line}`).join("\n");
    const { text: cut, truncated } = truncateAtSentenceBoundary(text, 500);
    expect(truncated).toBe(true);
    expect(cut.length).toBeLessThanOrEqual(500);
    expect(text.startsWith(cut)).toBe(true);
    expect(cut.endsWith("。")).toBe(true);

    const built = buildTopicDocument({
      ...documentArgs,
      project: { ...project, name: "Silo40", displayName: "Silo40" },
      topic: "docs",
      files: [{ path: "docs/HANDOVER.md", text }],
    });
    expect(built.document).toContain("truncated: this shard is capped");
  });

  it("writes a translation queue for pending shards", () => {
    const queue = buildTranslationQueue([
      {
        project: "Silo40",
        topic: "readme",
        file: "content/references/generated/silo40.readme.md",
        sourceUrl: "https://github.com/SamuelCheston/Silo40/blob/main/README.md",
        fetchedAt: "2026-11-30T01:02:03.000Z",
      },
    ], "2026-11-30T01:02:03.000Z");
    expect(queue).toContain("status: index");
    expect(queue).toContain("Pending shards: 1");
    expect(queue).toContain("| Silo40 | readme |");
  });

  it("uses the English translation name in the same directory", () => {
    expect(translatedShardFileName("Silo40", "readme")).toBe("silo40.readme.en.md");
    expect(translatedShardFileName("Armorial-Core", "api")).toBe("armorial-core.api.en.md");
  });

  it("marks a translated shard canonical and its Chinese source superseded", () => {
    const state = applyTranslationState(
      { status: "ok", lang: "zh", contentStatus: "needs-translation", file: "content/references/generated/silo40.readme.md", sourceUrl: "https://github.com/SamuelCheston/Silo40" },
      {
        canonicalFile: "content/references/generated/silo40.readme.en.md",
        sourceShardFile: "content/references/generated/silo40.readme.md",
        fetchedAt: "2026-11-30T01:02:03.000Z",
      },
    );
    expect(state.lang).toBe("en");
    expect(state.contentStatus).toBe("canonical");
    expect(state.file).toBe("content/references/generated/silo40.readme.en.md");
    expect(state.sourceShard).toEqual({
      file: "content/references/generated/silo40.readme.md",
      lang: "zh",
      status: "superseded",
    });
    expect(state.sourceUrl).toBe("https://github.com/SamuelCheston/Silo40");
  });

  it("keeps translated shards out of the queue and untranslated ones in it", () => {
    const projects = [{ name: "Silo40", displayName: "Silo40" }, { name: "Scribe", displayName: "Scribe" }];
    const entries = translationEntries({
      Silo40: {
        topics: {
          readme: applyTranslationState(
            { status: "ok", lang: "zh", contentStatus: "needs-translation" },
            {
              canonicalFile: "content/references/generated/silo40.readme.en.md",
              sourceShardFile: "content/references/generated/silo40.readme.md",
              fetchedAt: "2026-11-30T01:02:03.000Z",
            },
          ),
          docs: { status: "ok", lang: "zh", contentStatus: "needs-translation", file: "content/references/generated/silo40.docs.md" },
        },
      },
      Scribe: {
        topics: {
          api: { status: "ok", lang: "en", contentStatus: "canonical", file: "content/references/generated/scribe.api.md" },
        },
      },
    }, projects);
    expect(entries.map((entry: { project: string; topic: string }) => `${entry.project}/${entry.topic}`)).toEqual(["Silo40/docs"]);
    expect(buildTranslationQueue(entries, "2026-11-30T01:02:03.000Z")).toContain("Pending shards: 1");
  });

  it("renders an explicit empty queue", () => {
    const queue = buildTranslationQueue([], "2026-11-30T01:02:03.000Z");
    expect(queue).toContain("Pending shards: 0");
    expect(queue).toContain("None pending. Every Chinese shard has an English canonical.");
  });

  it("extracts stack facts from real manifest shapes with file provenance", () => {
    const goMod = summarizeManifest("go.mod", [
      "module github.com/CoreMatch/Scribe",
      "",
      "go 1.26.11",
      "",
      "require (",
      "\tgithub.com/gin-gonic/gin v1.12.0",
      "\tgithub.com/redis/go-redis/v9 v9.24.0",
      "\tgithub.com/cespare/xxhash/v2 v2.3.0 // indirect",
      ")",
    ].join("\n"));
    expect(goMod.runtime).toEqual(["Go 1.26.11"]);
    expect(goMod.language).toEqual(["Go"]);
    expect(goMod.frameworks).toEqual(["Gin"]);
    expect(goMod.dependencies).toEqual(["github.com/redis/go-redis/v9 v9.24.0"]);
    expect(goMod.tooling).toEqual(["Go modules"]);

    const packageJson = summarizeManifest("frontend/package.json", JSON.stringify({
      scripts: { build: "tsc -b && vite build" },
      dependencies: { react: "^19.2.8", "@mui/material": "^9.3.1" },
      devDependencies: { typescript: "~6.0.2", vite: "^8.2.2" },
    }));
    expect(packageJson.language).toEqual(["TypeScript"]);
    expect(packageJson.frameworks).toEqual(["React"]);
    expect(packageJson.dependencies).toContain("@mui/material ^9.3.1");
    expect(packageJson.tooling).toEqual(expect.arrayContaining(["npm scripts", "TypeScript", "Vite"]));
  });

  it("rejects unparsable manifests instead of guessing", () => {
    expect(() => summarizeManifest("package.json", "{not json")).toThrow(/not valid JSON/);
    expect(() => summarizeManifest("Dockerfile", "# no instructions")).toThrow(/no FROM/);
  });

  it("selects nested manifests for monorepos and ignores vendored copies", () => {
    const paths = [
      "README.md",
      "frontend/package.json",
      "backend/go.mod",
      "remote_deploy/go.mod",
      "node_modules/pkg/package.json",
      "vendor/lib/go.mod",
    ];
    expect(selectTopicFiles("stack", paths)).toEqual([
      "frontend/package.json",
      "backend/go.mod",
      "remote_deploy/go.mod",
    ]);
  });

  it("builds a stack shard whose fields each cite the source manifest", () => {
    const built = buildStackDocument({
      ...documentArgs,
      project: { ...project, name: "Scribe", displayName: "Scribe" },
      topic: "stack",
      files: [
        { path: "go.mod", text: "module github.com/CoreMatch/Scribe\n\ngo 1.26.11\n\nrequire (\n\tgithub.com/gin-gonic/gin v1.12.0\n)" },
        { path: "Makefile", text: "build:\n\tgo build ./..." },
      ],
    });
    expect(built.document).toContain("topic: stack");
    expect(built.document).toContain("## go.mod");
    expect(built.document).toContain("- Runtime: Go 1.26.11 (from go.mod)");
    expect(built.document).toContain("- Language: Go (from go.mod)");
    expect(built.document).toContain("- Frameworks: Gin (from go.mod)");
    expect(built.document).toContain("- Build tooling: GNU Make (from Makefile)");
    expect(built.document).toContain("missing manifests are not inferred");
    expect(built.lang).toBe("en");
    expect(built.contentStatus).toBe("canonical");
  });

  it("treats only successful shards inside the max age as fresh", () => {
    const now = Date.parse("2026-11-30T12:00:00.000Z");
    const hour = 60 * 60 * 1_000;
    const base = { status: "ok", lang: "en", contentStatus: "canonical", file: "x" };
    expect(isFreshShard({ ...base, lastSuccessAt: "2026-11-30T11:00:00.000Z" }, now, 24 * hour)).toBe(true);
    expect(isFreshShard({ ...base, lastSuccessAt: "2026-11-29T11:00:00.000Z" }, now, 24 * hour)).toBe(false);
    expect(isFreshShard({ ...base, status: "missing", lastSuccessAt: "2026-11-30T11:00:00.000Z" }, now, 24 * hour)).toBe(false);
    expect(isFreshShard({ status: "ok", lastSuccessAt: "2026-11-30T11:00:00.000Z", file: "x" }, now, 24 * hour)).toBe(false);
  });
});
