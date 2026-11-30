import { describe, expect, it } from "vitest";
// @ts-expect-error - 同步脚本是独立 ESM 脚本，没有类型声明
import { buildTopicDocument, cleanReadme, isEnglishDominant, readableLength, selectTopicFiles, shardFileName } from "../scripts/sync-references.mjs";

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

  it("builds a shard with source URL and fetch time", () => {
    const document = buildTopicDocument({
      ...documentArgs,
      topic: "readme",
      files: [{ path: "README.md", text: "# Armorial-Core\n\nArmorial Core provides shared identity and token services for every connected application." }],
    });
    expect(document).toContain("lang: en");
    expect(document).toContain("status: generated");
    expect(document).toContain("topic: readme");
    expect(document).toContain("url: https://github.com/CoreMatch/Armorial-Core/blob/main/README.md");
    expect(document).toContain("fetchedAt: 2026-11-30T01:02:03.000Z");
    expect(document).toContain("Topics: identity, oauth2");
  });

  it("keeps build manifests without applying prose language checks", () => {
    const document = buildTopicDocument({
      ...documentArgs,
      topic: "build",
      files: [{ path: "package.json", text: '{"name":"armorial-core","private":true}' }],
    });
    expect(document).toContain("topic: build");
    expect(document).toContain('"name":"armorial-core"');
    expect(isEnglishDominant('{"name":"armorial-core"}')).toBe(true);
  });

  it("rejects empty or non-English bodies instead of producing a shard", () => {
    expect(() => buildTopicDocument({
      ...documentArgs,
      topic: "readme",
      files: [{ path: "README.md", text: "## License\n\nMIT" }],
    })).toThrow("body empty after cleaning");
    expect(() => buildTopicDocument({
      ...documentArgs,
      topic: "docs",
      files: [{ path: "docs/README.md", text: "这是中文文档，说明这个项目如何启动和部署，内容足够长以通过长度检查。这是中文文档，说明这个项目如何启动和部署，内容足够长以通过长度检查。" }],
    })).toThrow("not English");
  });
});
