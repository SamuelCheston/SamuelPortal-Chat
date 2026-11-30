import { describe, expect, it } from "vitest";
// @ts-expect-error - 同步脚本是独立 ESM 脚本，没有类型声明
import { buildTopicDocument, buildTranslationQueue, cleanReadme, isEnglishDominant, isFreshShard, readableLength, selectTopicFiles, shardFileName } from "../scripts/sync-references.mjs";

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
