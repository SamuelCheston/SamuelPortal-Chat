import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadReferenceSources } from "@/lib/references";
import { ReferenceCache } from "@/lib/reference-cache";
import { getRemoteReferenceHealth, recordRemoteReferenceAttempt } from "@/lib/remote-reference-status";
import {
  buildGitHubSearchQueries,
  htmlToText,
  isFreshQuery,
  needsRemoteReferences,
  retrieveRemoteReferences,
  selectReferenceSources,
} from "@/lib/remote-references";
import { tokenize } from "@/lib/text";
import type { ReferenceChunk, ReferenceSource } from "@/lib/types";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/references", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/references")>(),
  loadReferenceSources: vi.fn(),
}));

function source(url: string, title = "Armorial-Core documentation", context = "Armorial-Core database schema"): ReferenceSource {
  return { url, title, context, documentId: "project-further", tokens: tokenize(`${title} ${context} ${url}`) };
}

function localChunk(content = "Armorial-Core 是身份与 OAuth2 授权核心。"): ReferenceChunk {
  return {
    id: "local",
    documentId: "project-further",
    title: "Armorial-Core",
    locator: "Armorial-Core",
    content,
    tokens: tokenize(content),
  };
}

function response(body: string, contentType = "text/plain"): Response {
  return new Response(body, { headers: { "Content-Type": contentType } });
}

function isGitHubSearch(input: RequestInfo | URL): boolean {
  return String(input).startsWith("https://api.github.com/search/");
}

function searchResponse(items: unknown[] = []): Response {
  return response(JSON.stringify({ items }), "application/json");
}

function repository(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    full_name: "example/blessing-skin",
    description: "A skin and texture library",
    default_branch: "main",
    fork: false,
    archived: false,
    stargazers_count: 120,
    topics: ["minecraft", "skins"],
    language: "PHP",
    pushed_at: "2026-11-28T00:00:00Z",
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("GITHUB_TOKEN", "");
});

describe("remote retrieval decisions", () => {
  it("only expands when local evidence is missing or incomplete", () => {
    expect(needsRemoteReferences("Armorial-Core 是什么项目？", [localChunk()])).toBe(false);
    expect(needsRemoteReferences("Armorial-Core 的数据库表结构是什么？", [localChunk()])).toBe(true);
    expect(needsRemoteReferences("Silo40 的最新路线图是什么？", [localChunk("Silo40 是可换题材的模拟引擎，路线图见 docs/roadmap.md。")])).toBe(true);
    expect(needsRemoteReferences("火星基地的供电功率是多少？", [])).toBe(true);
  });

  it("expands comparisons even when local evidence mentions both names", () => {
    expect(needsRemoteReferences("Armorial 和 BlessingSkin 的区别", [localChunk("Armorial 与 BlessingSkin 都涉及皮肤。")])).toBe(true);
  });

  it("reads primary project sources when a definition query only has a local summary", () => {
    const summary = localChunk("BlessingSkin 是外部参考。[官方仓库](https://github.com/bs-community/blessing-skin-server)");
    expect(needsRemoteReferences("什么是 BlessingSkin？", [summary])).toBe(true);
  });

  it("builds bounded repository searches for comparisons and named projects", () => {
    expect(buildGitHubSearchQueries("What is the difference between Armorial and BlessingSkin?")).toEqual([
      '"blessingskin" OR "blessing-skin" in:name,description,readme',
      '"armorial" in:name,description,readme',
    ]);
    expect(buildGitHubSearchQueries("Compare blessing-skin and Armorial")).toEqual([
      '"blessing-skin" OR "blessingskin" in:name,description,readme',
      '"armorial" in:name,description,readme',
    ]);
    expect(buildGitHubSearchQueries("Rust async programming")).toEqual([
      '"rust" "async" "programming" in:name,description,readme',
    ]);
    expect(buildGitHubSearchQueries("火星基地的供电功率")).toHaveLength(1);
  });

  it("detects freshness without tying it to a specific language", () => {
    expect(isFreshQuery("最新版本")).toBe(true);
    expect(isFreshQuery("latest release")).toBe(true);
    expect(isFreshQuery("stable architecture")).toBe(false);
  });

  it("selects every matching whitelist source without a source-count cap", () => {
    const sources = [
      source("https://github.com/example/one/blob/main/README.md"),
      source("https://github.com/example/two/blob/main/README.md"),
      source("https://github.com/example/three/blob/main/README.md"),
      source("https://github.com/example/other/blob/main/README.md", "Silo40 documentation", "Silo40 simulation engine"),
    ];
    const selected = selectReferenceSources("Armorial-Core 数据库表结构", sources);
    expect(selected).toHaveLength(3);
    expect(selected.every(({ context }) => context.includes("Armorial-Core"))).toBe(true);
  });

  it("does not treat the portal's own reference files as external evidence", () => {
    const mirror = source("https://github.com/SamuelCheston/SamuelPortal-Chat/blob/main/content/references/ecosystems.md");
    const external = source("https://github.com/bs-community/blessing-skin-server/blob/main/README.md", "BlessingSkin", "BlessingSkin server");
    expect(selectReferenceSources("BlessingSkin", [mirror, external])).toEqual([external]);
  });

  it("does not treat GitHub profile pages as project evidence", () => {
    const profile = source("https://github.com/SamuelCheston?tab=repositories", "Samuel 的项目目录", "Armorial repositories");
    const external = source("https://github.com/bs-community/blessing-skin-server", "BlessingSkin", "BlessingSkin server");
    expect(selectReferenceSources("Compare Armorial and BlessingSkin", [profile, external])).toEqual([external]);
  });

  it("selects whitelist sources by the question instead of local anchors alone", () => {
    const sources = [
      source("https://github.com/example/armorial/blob/main/docs/api.md"),
      source("https://github.com/example/silo40/blob/main/README.md", "Silo40", "Silo40 engine"),
    ];
    expect(selectReferenceSources("数据库表结构", sources, [localChunk()])).toEqual([]);
    expect(selectReferenceSources("Armorial-Core 数据库表结构", sources, [localChunk()])).toEqual([sources[0]]);
  });

  it("translates a Chinese question through local evidence before searching", async () => {
    vi.mocked(loadReferenceSources).mockResolvedValue([]);
    const silo = { ...localChunk("Silo40 是可换题材的模拟引擎，支持自定义规则。"), title: "Silo40", locator: "Silo40" };
    const fetcher = vi.fn<typeof fetch>(async () => searchResponse());
    await retrieveRemoteReferences("模拟引擎的规则怎么配置？", [silo], new AbortController().signal, fetcher, null);
    const firstSearch = new URL(String(fetcher.mock.calls[0][0]));
    expect(firstSearch.origin + firstSearch.pathname).toBe("https://api.github.com/search/repositories");
    expect(firstSearch.searchParams.get("q")).toContain("silo40");
  });

  it("does not fetch anything when local evidence is sufficient", async () => {
    vi.mocked(loadReferenceSources).mockResolvedValue([source("https://github.com/example/repo/blob/main/README.md")]);
    const fetcher = vi.fn<typeof fetch>();
    expect(await retrieveRemoteReferences("Armorial-Core 是什么项目？", [localChunk()], new AbortController().signal, fetcher, null)).toEqual([]);
    expect(loadReferenceSources).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("searches GitHub anonymously when no whitelist source matches", async () => {
    vi.mocked(loadReferenceSources).mockResolvedValue([source("https://github.com/example/repo/blob/main/README.md")]);
    const fetcher = vi.fn<typeof fetch>(async () => searchResponse());
    expect(await retrieveRemoteReferences("UnknownWidget repository", [], new AbortController().signal, fetcher, null)).toEqual([]);
    expect(fetcher).toHaveBeenCalled();
    expect(new URL(String(fetcher.mock.calls[0][0])).pathname).toBe("/search/repositories");
    expect(fetcher.mock.calls.every(([input]) => isGitHubSearch(input))).toBe(true);
    expect(fetcher.mock.calls[0][1]?.headers).not.toHaveProperty("Authorization");
  });

  it("retries code and issue searches when repository search finds nothing", async () => {
    vi.mocked(loadReferenceSources).mockResolvedValue([]);
    const issue = {
      html_url: "https://github.com/example/widget/issues/7",
      title: "Widget runtime behavior",
      body: "The widget runtime keeps connections alive and documents the retry policy for clients.",
    };
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.startsWith("https://api.github.com/search/repositories")) return searchResponse();
      if (url.startsWith("https://api.github.com/search/issues")) return response(JSON.stringify({ items: [issue] }), "application/json");
      if (url.startsWith("https://api.github.com/repos/example/widget/issues/7")) return response(JSON.stringify(issue), "application/json");
      throw new Error(`Unexpected URL: ${url}`);
    });

    const chunks = await retrieveRemoteReferences("Widget runtime behavior", [], new AbortController().signal, fetcher, null);
    expect(fetcher.mock.calls.some(([input]) => String(input).startsWith("https://api.github.com/search/issues"))).toBe(true);
    expect(chunks.map(({ content }) => content).join("\n")).toContain("retry policy");
  });

  it("distinguishes exhausted active searches from attempts without a search", () => {
    recordRemoteReferenceAttempt({ chunks: 0, failures: 0, searches: 0 });
    expect(getRemoteReferenceHealth().outcome).toBe("empty");
    recordRemoteReferenceAttempt({ chunks: 0, failures: 0, searches: 3, contentChars: 0 });
    expect(getRemoteReferenceHealth().outcome).toBe("exhausted");
    expect(getRemoteReferenceHealth().searches).toBe(3);
  });
});

describe("GitHub repository discovery", () => {
  it("finds an external project anonymously and uses its README as evidence", async () => {
    vi.mocked(loadReferenceSources).mockResolvedValue([]);
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      if (isGitHubSearch(input)) return searchResponse([repository()]);
      if (String(input).endsWith("/repos/example/blessing-skin/readme")) {
        return response(JSON.stringify({ content: Buffer.from("# BlessingSkin\n\nA texture library with player profiles.").toString("base64") }), "application/json");
      }
      throw new Error(`Unexpected URL: ${input}`);
    });

    const chunks = await retrieveRemoteReferences("Tell me about BlessingSkin", [], new AbortController().signal, fetcher, null);
    const searchUrl = new URL(String(fetcher.mock.calls[0][0]));
    expect(searchUrl.searchParams.get("q")).toBe('"blessingskin" OR "blessing-skin" in:name,description,readme');
    expect(chunks.map(({ content }) => content).join("\n")).toContain("player profiles");
    expect(chunks[0]?.title).toContain("example/blessing-skin");
    expect(chunks[0]?.url).toBe("https://github.com/example/blessing-skin");
  });

  it("reserves whitelist slots for both sides when one project dominates the catalog", async () => {
    const armorialSources = Array.from({ length: 6 }, (_, index) =>
      source(`https://github.com/example/armorial/blob/main/docs/${index}.md`));
    const blessingSkin = source(
      "https://github.com/bs-community/blessing-skin-server",
      "BlessingSkin",
      "BlessingSkin server",
    );
    vi.mocked(loadReferenceSources).mockResolvedValue([...armorialSources, blessingSkin]);
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      if (isGitHubSearch(input)) return searchResponse();
      if (String(input).endsWith("/repos/bs-community/blessing-skin-server/readme")) {
        return response(JSON.stringify({
          content: Buffer.from("# Blessing Skin\n\nAn independent Minecraft skin and texture server.").toString("base64"),
        }), "application/json");
      }
      return response("# Armorial\n\nIdentity and authentication core.");
    });

    const chunks = await retrieveRemoteReferences("Armorial 和 BlessingSkin 的区别", [], new AbortController().signal, fetcher, null);

    expect(chunks.some(({ content }) => content.includes("independent Minecraft skin"))).toBe(true);
    expect(chunks.some(({ content }) => content.includes("Identity and authentication"))).toBe(true);
  });

  it("uses discovered repositories named by the question alongside whitelist sources", async () => {
    const armorialSources = Array.from({ length: 6 }, (_, index) =>
      source(`https://github.com/example/armorial/blob/main/docs/${index}.md`));
    vi.mocked(loadReferenceSources).mockResolvedValue(armorialSources);
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      if (isGitHubSearch(input)) {
        const query = new URL(String(input)).searchParams.get("q") || "";
        return searchResponse([repository({
          full_name: query.includes("blessingskin") ? "bs-community/blessing-skin-server" : "CoreMatch/Armorial-Core",
        })]);
      }
      if (String(input).endsWith("/readme")) {
        return response(JSON.stringify({
          content: Buffer.from(`# ${String(input)}\n\nPrimary project documentation.`).toString("base64"),
        }), "application/json");
      }
      return response("# Armorial\n\nWhitelisted identity documentation.");
    });

    await retrieveRemoteReferences("Compare Armorial and BlessingSkin", [], new AbortController().signal, fetcher, null);

    const readmeCalls = fetcher.mock.calls.filter(([input]) => String(input).endsWith("/readme"));
    expect(readmeCalls.some(([input]) => String(input).includes("/bs-community/blessing-skin-server/"))).toBe(true);
    expect(readmeCalls.some(([input]) => String(input).includes("/CoreMatch/Armorial-Core/"))).toBe(true);
    expect(fetcher.mock.calls.some(([input]) => String(input).startsWith("https://raw.githubusercontent.com/example/armorial/"))).toBe(true);
  });

  it("caps discovered repositories and prefers original repositories over forks", async () => {
    vi.mocked(loadReferenceSources).mockResolvedValue([]);
    const items = [
      repository({ full_name: "example/fork", fork: true }),
      repository({ full_name: "example/one" }),
      repository({ full_name: "example/two" }),
      repository({ full_name: "example/three" }),
      repository({ full_name: "example/four" }),
    ];
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      if (isGitHubSearch(input)) return searchResponse(items);
      if (String(input).endsWith("/readme")) {
        return response(JSON.stringify({ content: Buffer.from("# Repository documentation").toString("base64") }), "application/json");
      }
      throw new Error(`Unexpected URL: ${input}`);
    });

    await retrieveRemoteReferences("Compare Armorial and BlessingSkin", [], new AbortController().signal, fetcher, null);
    const readmeCalls = fetcher.mock.calls.filter(([input]) => String(input).endsWith("/readme"));
    expect(readmeCalls).toHaveLength(3);
    expect(readmeCalls.some(([input]) => String(input).includes("/fork/"))).toBe(false);
  });

  it("reserves repository slots for both sides of a comparison", async () => {
    vi.mocked(loadReferenceSources).mockResolvedValue([]);
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      if (isGitHubSearch(input)) {
        const query = new URL(String(input)).searchParams.get("q") || "";
        return query.includes("blessingskin")
          ? searchResponse([repository({ full_name: "bs-community/blessing-skin-server" })])
          : searchResponse([
              repository({ full_name: "CoreMatch/Armorial-Core" }),
              repository({ full_name: "CoreMatch/Armorial-WebUI" }),
            ]);
      }
      if (String(input).endsWith("/readme")) {
        return response(JSON.stringify({ content: Buffer.from("# Project documentation").toString("base64") }), "application/json");
      }
      throw new Error(`Unexpected URL: ${input}`);
    });

    await retrieveRemoteReferences("Compare Armorial and BlessingSkin", [], new AbortController().signal, fetcher, null);
    const readmeCalls = fetcher.mock.calls.filter(([input]) => String(input).endsWith("/readme"));
    expect(readmeCalls).toHaveLength(3);
    expect(readmeCalls.some(([input]) => String(input).includes("/bs-community/blessing-skin-server/"))).toBe(true);
    expect(readmeCalls.some(([input]) => String(input).includes("/CoreMatch/Armorial-Core/"))).toBe(true);
  });

  it("keeps every section instead of truncating evidence per document", async () => {
    vi.mocked(loadReferenceSources).mockResolvedValue([]);
    const longReadme = Array.from({ length: 12 }, (_, index) => `## Section ${index + 1}\n\nArmorial BlessingSkin evidence ${index + 1}.`).join("\n\n");
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      if (isGitHubSearch(input)) {
        const query = new URL(String(input)).searchParams.get("q") || "";
        return query.includes("blessingskin")
          ? searchResponse([repository({ full_name: "bs-community/blessing-skin-server" })])
          : searchResponse([repository({ full_name: "CoreMatch/Armorial-Core" })]);
      }
      if (String(input).endsWith("/readme")) {
        return response(JSON.stringify({ content: Buffer.from(longReadme).toString("base64") }), "application/json");
      }
      throw new Error(`Unexpected URL: ${input}`);
    });

    const chunks = await retrieveRemoteReferences("Compare Armorial and BlessingSkin", [], new AbortController().signal, fetcher, null);
    const counts = new Map<string, number>();
    for (const chunk of chunks) counts.set(chunk.documentId, (counts.get(chunk.documentId) || 0) + 1);
    expect(counts.size).toBe(2);
    expect([...counts.values()].every((count) => count === 12)).toBe(true);
  });

  it("keeps whitelist evidence when GitHub search is rate limited", async () => {
    vi.mocked(loadReferenceSources).mockResolvedValue([
      source("https://github.com/example/armorial/blob/main/docs/good.md"),
    ]);
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      if (isGitHubSearch(input)) return new Response("rate limited", { status: 403 });
      if (String(input).endsWith("/good.md")) return response("# Armorial-Core database\n\nAvailable schema.");
      throw new Error(`Unexpected URL: ${input}`);
    });

    const chunks = await retrieveRemoteReferences("Armorial-Core database", [], new AbortController().signal, fetcher, null);
    expect(chunks.map(({ content }) => content).join("\n")).toContain("Available schema.");
  });

  it("briefly caches rate-limit failures to avoid hammering the anonymous API", async () => {
    vi.mocked(loadReferenceSources).mockResolvedValue([]);
    const directory = await mkdtemp(path.join(tmpdir(), "portal-reference-cache-"));
    const cache = new ReferenceCache(directory);
    const fetcher = vi.fn<typeof fetch>(async () => new Response("rate limited", { status: 403 }));
    try {
      await retrieveRemoteReferences("Tell me about BlessingSkin", [], new AbortController().signal, fetcher, cache);
      const callsAfterFirst = fetcher.mock.calls.length;
      await retrieveRemoteReferences("Tell me about BlessingSkin", [], new AbortController().signal, fetcher, cache);
      expect(callsAfterFirst).toBeGreaterThan(0);
      expect(fetcher).toHaveBeenCalledTimes(callsAfterFirst);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("reuses formatted search and document caches without storing the raw question", async () => {
    vi.mocked(loadReferenceSources).mockResolvedValue([]);
    const directory = await mkdtemp(path.join(tmpdir(), "portal-reference-cache-"));
    const cache = new ReferenceCache(directory);
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      if (isGitHubSearch(input)) return searchResponse([repository()]);
      if (String(input).endsWith("/readme")) {
        return response(JSON.stringify({ content: Buffer.from("# BlessingSkin\n\nCached texture documentation.").toString("base64") }), "application/json");
      }
      throw new Error(`Unexpected URL: ${input}`);
    });

    try {
      const first = await retrieveRemoteReferences("Tell me about BlessingSkin", [], new AbortController().signal, fetcher, cache);
      const callsAfterFirst = fetcher.mock.calls.length;
      const second = await retrieveRemoteReferences("Tell me about BlessingSkin", [], new AbortController().signal, fetcher, cache);
      expect(second).toEqual(first);
      expect(fetcher).toHaveBeenCalledTimes(callsAfterFirst);

      const files = await readdir(directory);
      const cachedText = (await Promise.all(files.map((file) => readFile(path.join(directory, file), "utf8")))).join("\n");
      expect(cachedText).toContain("Cached texture documentation.");
      expect(cachedText).not.toContain("Tell me about BlessingSkin");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("merges concurrent identical searches and document fetches", async () => {
    vi.mocked(loadReferenceSources).mockResolvedValue([]);
    let releaseSearch: ((value: Response) => void) | undefined;
    const searchGate = new Promise<Response>((resolve) => {
      releaseSearch = resolve;
    });
    let searchCalls = 0;
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      if (isGitHubSearch(input)) {
        searchCalls += 1;
        return searchGate;
      }
      if (String(input).endsWith("/readme")) {
        return response(JSON.stringify({ content: Buffer.from("# BlessingSkin\n\nShared documentation.").toString("base64") }), "application/json");
      }
      throw new Error(`Unexpected URL: ${input}`);
    });

    const first = retrieveRemoteReferences("Tell me about BlessingSkin", [], new AbortController().signal, fetcher, null);
    const second = retrieveRemoteReferences("Tell me about BlessingSkin", [], new AbortController().signal, fetcher, null);
    await vi.waitFor(() => expect(loadReferenceSources).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(searchCalls).toBe(1), { timeout: 5_000 });
    releaseSearch?.(searchResponse([repository()]));
    const [firstChunks, secondChunks] = await Promise.all([first, second]);
    expect(secondChunks).toEqual(firstChunks);
    expect(fetcher.mock.calls.filter(([input]) => String(input).endsWith("/readme"))).toHaveLength(1);
  });
});

describe("whitelist document fetching", () => {
  it("fetches all selected GitHub files as raw Markdown and wraps their content as references", async () => {
    const sources = [
      source("https://github.com/example/armorial/blob/main/docs/one.md"),
      source("https://github.com/example/armorial/blob/main/docs/two.md"),
    ];
    vi.mocked(loadReferenceSources).mockResolvedValue(sources);
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (isGitHubSearch(input)) return searchResponse();
      if (url.endsWith("/one.md")) return response("# Armorial-Core database\n\nUsers table stores identity records.");
      if (url.endsWith("/two.md")) return response("# Armorial-Core OAuth\n\nOAuth clients use PKCE.");
      throw new Error(`Unexpected URL: ${url}`);
    });

    const chunks = await retrieveRemoteReferences("Armorial-Core 数据库表结构", [], new AbortController().signal, fetcher, null);
    const rawCalls = fetcher.mock.calls.filter(([input]) => String(input).startsWith("https://raw.githubusercontent.com/"));
    expect(rawCalls).toHaveLength(2);
    expect(rawCalls.every(([input]) => String(input).startsWith("https://raw.githubusercontent.com/example/armorial/main/"))).toBe(true);
    expect(chunks.map(({ content }) => content).join("\n")).toContain("Users table stores identity records.");
    expect(chunks.map(({ content }) => content).join("\n")).toContain("OAuth clients use PKCE.");
    expect(chunks.every(({ documentId }) => documentId.startsWith("web-"))).toBe(true);
  });

  it("discards footer sections and navigation blocks from fetched documents", async () => {
    vi.mocked(loadReferenceSources).mockResolvedValue([
      source("https://github.com/example/armorial", "Armorial", "Armorial identity"),
    ]);
    const readme = [
      "# Armorial",
      "",
      "Armorial is the identity and OAuth2 core of the ecosystem, serving every connected service.",
      "",
      "## Features",
      "",
      "Single sign-on, WebAuthn and account migration are supported for all connected players and clients.",
      "",
      "## License",
      "",
      "MIT License. Copyright 2026 Samuel.",
      "",
      "## Learn more",
      "",
      "- [Documentation](https://example.com/docs)",
      "- [Contributing](https://example.com/contributing)",
      "",
      "## Scope",
      "",
      "This section is outside the product body.",
      "",
      "## Boundary",
      "",
      "Do not describe product capabilities here.",
      "",
      "## Contributing",
      "",
      "See the contribution guide.",
      "",
      "## Security policy",
      "",
      "Report vulnerabilities privately.",
    ].join("\n");
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      if (isGitHubSearch(input)) return searchResponse();
      if (String(input).endsWith("/repos/example/armorial/readme")) {
        return response(JSON.stringify({ content: Buffer.from(readme).toString("base64") }), "application/json");
      }
      throw new Error(`Unexpected URL: ${input}`);
    });

    const chunks = await retrieveRemoteReferences("Armorial identity and OAuth2", [], new AbortController().signal, fetcher, null);
    const content = chunks.map(({ content }) => content).join("\n");
    expect(content).toContain("identity and OAuth2 core");
    expect(content).toContain("Single sign-on");
    expect(content).not.toContain("MIT License");
    expect(content).not.toContain("outside the product body");
    expect(content).not.toContain("Report vulnerabilities privately");
  });

  it("drops a document that has no substantive body", async () => {
    vi.mocked(loadReferenceSources).mockResolvedValue([
      source("https://github.com/example/armorial", "Armorial", "Armorial identity"),
    ]);
    const readme = [
      "[![Build](https://img.shields.io/badge/build-passing-green)](https://example.com/build)",
      "",
      "## License",
      "",
      "MIT",
      "",
      "## Learn more",
      "",
      "- [Home](https://example.com)",
      "- [Docs](https://example.com/docs)",
      "",
      "## Contributing",
      "",
      "- [Guide](https://example.com/guide)",
    ].join("\n");
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      if (isGitHubSearch(input)) return searchResponse();
      if (String(input).endsWith("/repos/example/armorial/readme")) {
        return response(JSON.stringify({ content: Buffer.from(readme).toString("base64") }), "application/json");
      }
      throw new Error(`Unexpected URL: ${input}`);
    });

    const chunks = await retrieveRemoteReferences("Armorial identity and OAuth2", [], new AbortController().signal, fetcher, null);
    expect(chunks).toEqual([]);
    expect(getRemoteReferenceHealth().outcome).toBe("filtered");
  });

  it("uses the subject's overview instead of knowledge trees for identity questions", async () => {
    vi.mocked(loadReferenceSources).mockResolvedValue([
      source("https://github.com/example/armorial-core/tree/main/knowledge"),
      source("https://github.com/example/armorial-core"),
      source("https://github.com/example/armorial-webui/tree/main/knowledge", "Armorial-WebUI documentation", "Armorial-WebUI components"),
    ]);
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (isGitHubSearch(input)) return searchResponse();
      if (url.endsWith("/repos/example/armorial-core/readme")) {
        return response(JSON.stringify({
          content: Buffer.from("# Armorial-Core\n\nIdentity core and OAuth2 authorization center.").toString("base64"),
          encoding: "base64",
        }), "application/json");
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const chunks = await retrieveRemoteReferences("Armorial-Core 是什么？", [], new AbortController().signal, fetcher, null);
    expect(chunks.map(({ content }) => content).join("\n")).toContain("Identity core and OAuth2");
    expect(fetcher.mock.calls.some(([input]) => String(input).includes("/git/trees/"))).toBe(false);
    expect(fetcher.mock.calls.some(([input]) => isGitHubSearch(input))).toBe(false);
  });

  it("recursively reads text documents inside a whitelisted GitHub directory", async () => {
    vi.mocked(loadReferenceSources).mockResolvedValue([
      source("https://github.com/example/armorial/tree/main/knowledge"),
    ]);
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (isGitHubSearch(input)) return searchResponse();
      if (url.startsWith("https://api.github.com/repos/example/armorial/git/trees/main")) {
        return response(JSON.stringify({
          tree: [
            { path: "knowledge/database.md", type: "blob" },
            { path: "knowledge/nested/oauth.yaml", type: "blob" },
            { path: "knowledge/diagram.png", type: "blob" },
            { path: "outside/secret.md", type: "blob" },
            { path: "knowledge/subdirectory", type: "tree" },
          ],
        }), "application/json");
      }
      if (url.endsWith("/knowledge/database.md")) return response("# Database\n\nIdentity records are relational.");
      if (url.endsWith("/knowledge/nested/oauth.yaml")) return response("oauth:\n  pkce: required");
      throw new Error(`Unexpected URL: ${url}`);
    });

    const chunks = await retrieveRemoteReferences("Armorial-Core database schema", [], new AbortController().signal, fetcher, null);
    expect(fetcher.mock.calls.filter(([input]) => String(input).includes("/git/trees/main"))).toHaveLength(1);
    expect(chunks.map(({ content }) => content).join("\n")).toContain("Identity records are relational.");
    expect(chunks.map(({ content }) => content).join("\n")).toContain("pkce: required");
    expect(fetcher.mock.calls.some(([input]) => String(input).includes("diagram.png") || String(input).includes("outside/secret.md"))).toBe(false);
  });

  it("keeps evidence from every document in a repository", async () => {
    vi.mocked(loadReferenceSources).mockResolvedValue([
      source("https://github.com/example/armorial/tree/main/knowledge", "Armorial", "Armorial knowledge"),
      source("https://github.com/bs-community/blessing-skin-server", "BlessingSkin", "BlessingSkin server"),
    ]);
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (isGitHubSearch(input)) return searchResponse();
      if (url.startsWith("https://api.github.com/repos/example/armorial/git/trees/main")) {
        return response(JSON.stringify({
          tree: Array.from({ length: 10 }, (_, index) => ({ path: `knowledge/doc-${index}.md`, type: "blob" })),
        }), "application/json");
      }
      if (url.startsWith("https://raw.githubusercontent.com/example/armorial/")) {
        return response("# Armorial\n\n## Identity\n\nArmorial identity evidence.\n\n## OAuth\n\nArmorial OAuth evidence.");
      }
      if (url.endsWith("/repos/bs-community/blessing-skin-server/readme")) {
        return response(JSON.stringify({ content: Buffer.from("# Blessing Skin\n\nIndependent skin server evidence.").toString("base64") }), "application/json");
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const chunks = await retrieveRemoteReferences("Compare Armorial and BlessingSkin", [], new AbortController().signal, fetcher, null);
    const armorial = chunks.filter(({ url }) => url?.includes("example/armorial"));
    const blessingSkin = chunks.filter(({ url }) => url?.includes("bs-community/blessing-skin-server"));
    expect(armorial.length).toBeGreaterThan(6);
    expect(blessingSkin.length).toBeGreaterThan(0);
  });

  it("fetches the official BlessingSkin repository for a comparison", async () => {
    vi.mocked(loadReferenceSources).mockResolvedValue([
      source("https://github.com/bs-community/blessing-skin-server", "BlessingSkin", "BlessingSkin server"),
    ]);
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      if (isGitHubSearch(input)) return searchResponse();
      if (String(input).endsWith("/repos/bs-community/blessing-skin-server/readme")) {
        return response(JSON.stringify({ content: Buffer.from("# Blessing Skin Server\n\nA Minecraft skin and texture server.").toString("base64") }), "application/json");
      }
      throw new Error(`Unexpected URL: ${input}`);
    });

    const chunks = await retrieveRemoteReferences("Armorial 和 BlessingSkin 的区别", [], new AbortController().signal, fetcher, null);
    expect(chunks.map(({ content }) => content).join("\n")).toContain("Minecraft skin and texture server");
  });

  it("ranks informative README sections before applying the per-document cap", async () => {
    vi.mocked(loadReferenceSources).mockResolvedValue([
      source("https://github.com/bs-community/blessing-skin-server", "BlessingSkin", "BlessingSkin server"),
    ]);
    const readme = [
      "# Blessing Skin",
      "",
      `![Build badge](data:image/png;base64,${"A".repeat(300)})`,
      "",
      "- English - Simplified Chinese",
      "",
      "## Overview",
      "",
      "Blessing Skin is a web application where you can upload, manage and share custom skins and capes.",
      "",
      "## Features",
      "",
      "A fully functional skin hosting service with visual user, player and texture management.",
      "",
      "## Requirements",
      "",
      "PHP 8.1 with OpenSSL, PDO and GD extensions.",
    ].join("\n");
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      if (isGitHubSearch(input)) return searchResponse();
      return response(JSON.stringify({ content: Buffer.from(readme).toString("base64") }), "application/json");
    });

    const chunks = await retrieveRemoteReferences("Compare Armorial and BlessingSkin", [], new AbortController().signal, fetcher, null);
    const content = chunks.map(({ content }) => content).join("\n");

    expect(content).toContain("upload, manage and share");
    expect(content).toContain("visual user, player and texture management");
    expect(content).not.toContain("A".repeat(80));
    expect(content).not.toContain("- English - Simplified Chinese");
  });

  it("follows a linked translated README when the default README is only a language index", async () => {
    vi.mocked(loadReferenceSources).mockResolvedValue([
      source("https://github.com/bs-community/blessing-skin-server", "BlessingSkin", "BlessingSkin server"),
    ]);
    const landing = "- [简体中文](./README-zh.md)\n- **English**";
    const translated = [
      "# Blessing Skin",
      "",
      "Blessing Skin is a web application where you can upload, manage and share custom skins and capes.",
      "",
      "## Features",
      "",
      "- A fully functional skin hosting service",
      "- Multiple player names can be owned by one user",
      "- Visual user, player and texture management",
      "- Email verification and plugin extensibility",
    ].join("\n");
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (isGitHubSearch(input)) return searchResponse();
      if (url.endsWith("/repos/bs-community/blessing-skin-server/readme")) {
        return response(JSON.stringify({
          content: Buffer.from(landing).toString("base64"),
          encoding: "base64",
          html_url: "https://github.com/bs-community/blessing-skin-server/blob/dev/README.md",
        }), "application/json");
      }
      if (url.includes("/contents/README-zh.md") && url.includes("ref=dev")) {
        return response(JSON.stringify({
          content: Buffer.from(translated).toString("base64"),
          encoding: "base64",
        }), "application/json");
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const chunks = await retrieveRemoteReferences("什么是 blessing skin?", [], new AbortController().signal, fetcher, null);
    const content = chunks.map(({ content }) => content).join("\n");

    expect(content).toContain("upload, manage and share");
    expect(content).toContain("Multiple player names");
    expect(content).toContain("Email verification");
    expect(chunks.some(({ url }) => url?.includes("README-zh.md"))).toBe(true);
  });

  it("expands a whitelisted README blob when it only links to translations", async () => {
    vi.mocked(loadReferenceSources).mockResolvedValue([
      source("https://github.com/bs-community/blessing-skin-server/blob/main/README.md", "BlessingSkin", "BlessingSkin server"),
    ]);
    const landing = "- [简体中文](./README-zh.md)\n- **English**";
    const translated = [
      "# Blessing Skin",
      "",
      "Blessing Skin is a web application where you can upload, manage and share custom skins and capes.",
      "",
      "## Features",
      "",
      "- A fully functional skin hosting service",
      "- Multiple player names can be owned by one user",
      "- Email verification",
    ].join("\n");
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (isGitHubSearch(input)) return searchResponse();
      if (url === "https://raw.githubusercontent.com/bs-community/blessing-skin-server/main/README.md") return response(landing);
      if (url.includes("/contents/README-zh.md") && url.includes("ref=main")) {
        return response(JSON.stringify({
          content: Buffer.from(translated).toString("base64"),
          encoding: "base64",
        }), "application/json");
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const chunks = await retrieveRemoteReferences("什么是 blessing skin?", [], new AbortController().signal, fetcher, null);
    const content = chunks.map(({ content }) => content).join("\n");

    expect(content).toContain("upload, manage and share");
    expect(content).toContain("Multiple player names");
    expect(content).toContain("Email verification");
    expect(chunks.some(({ url }) => url?.includes("README-zh.md"))).toBe(true);
  });

  it("reads a whitelisted repository through its README", async () => {
    vi.mocked(loadReferenceSources).mockResolvedValue([source("https://github.com/example/armorial")]);
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      if (isGitHubSearch(input)) return searchResponse();
      expect(String(input)).toBe("https://api.github.com/repos/example/armorial/readme");
      return response(JSON.stringify({ content: Buffer.from("# Armorial-Core\n\nIdentity core.").toString("base64") }), "application/json");
    });
    const chunks = await retrieveRemoteReferences("Armorial-Core 数据库", [], new AbortController().signal, fetcher, null);
    expect(chunks[0]?.content).toContain("Identity core.");
  });

  it("fetches generic whitelisted HTML documents and strips active markup", async () => {
    vi.mocked(loadReferenceSources).mockResolvedValue([source("https://docs.example.com/armorial")]);
    const fetcher = vi.fn<typeof fetch>(async (input) => isGitHubSearch(input) ? searchResponse() : response(
      "<html><head><title>Armorial database</title><script>steal()</script></head><body><h1>Schema</h1><p>Users &amp; clients</p><script>alert(1)</script></body></html>",
      "text/html",
    ));
    const chunks = await retrieveRemoteReferences("Armorial database", [], new AbortController().signal, fetcher, null);
    expect(chunks[0]?.content).toContain("Armorial database");
    expect(chunks[0]?.content).toContain("Users & clients");
    expect(chunks[0]?.content).not.toContain("steal()");
    expect(chunks[0]?.content).not.toContain("alert(1)");
  });

  it("keeps successful sources when another source fails", async () => {
    vi.mocked(loadReferenceSources).mockResolvedValue([
      source("https://github.com/example/armorial/blob/main/docs/good.md"),
      source("https://github.com/example/armorial/blob/main/docs/missing.md"),
    ]);
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      if (isGitHubSearch(input)) return searchResponse();
      return String(input).endsWith("good.md")
        ? response("# Armorial-Core database\n\nAvailable schema.")
        : new Response("missing", { status: 404 });
    });
    const chunks = await retrieveRemoteReferences("Armorial-Core database", [], new AbortController().signal, fetcher, null);
    expect(chunks[0]?.content).toContain("Available schema.");
  });

  it("rejects private hosts and cross-host redirects without requesting them", async () => {
    vi.mocked(loadReferenceSources).mockResolvedValue([source("http://127.0.0.1/admin")]);
    const privateFetcher = vi.fn<typeof fetch>(async () => searchResponse());
    expect(await retrieveRemoteReferences("Armorial-Core database", [], new AbortController().signal, privateFetcher, null)).toEqual([]);
    expect(privateFetcher.mock.calls.every(([input]) => isGitHubSearch(input))).toBe(true);

    vi.mocked(loadReferenceSources).mockResolvedValue([source("https://docs.example.com/armorial")]);
    const redirectFetcher = vi.fn<typeof fetch>(async (input) => isGitHubSearch(input) ? searchResponse() : new Response(null, {
      status: 302,
      headers: { Location: "https://169.254.169.254/latest/meta-data" },
    }));
    expect(await retrieveRemoteReferences("Armorial-Core database", [], new AbortController().signal, redirectFetcher, null)).toEqual([]);
    expect(redirectFetcher.mock.calls.some(([input]) => String(input).includes("169.254.169.254"))).toBe(false);
  });

  it("propagates request cancellation", async () => {
    vi.mocked(loadReferenceSources).mockResolvedValue([source("https://github.com/example/armorial/blob/main/README.md")]);
    const controller = new AbortController();
    controller.abort();
    const fetcher = vi.fn<typeof fetch>(async (_input, init) => {
      if (init?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
      return response("unexpected");
    });
    await expect(retrieveRemoteReferences("Armorial-Core database", [], controller.signal, fetcher, null)).rejects.toThrow("Aborted");
  });
});

describe("HTML conversion", () => {
  it("keeps readable text and decodes entities", () => {
    expect(htmlToText("<h1>Portal</h1><p>First &amp; second</p><style>.hide{}</style>")).toBe("Portal\nFirst & second");
  });
});

describe("remote retrieval observability", () => {
  it("records and logs search failures without echoing the raw question", async () => {
    vi.mocked(loadReferenceSources).mockResolvedValue([]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetcher = vi.fn<typeof fetch>(async () => new Response("rate limited", { status: 403 }));
    try {
      const chunks = await retrieveRemoteReferences("Tell me about BlessingSkin", [], new AbortController().signal, fetcher, null);

      expect(chunks).toEqual([]);
      const health = getRemoteReferenceHealth();
      expect(health.outcome).toBe("failed");
      expect(health.failures).toBeGreaterThan(0);
      expect(health.lastError).toBeTruthy();
      expect(health.githubTokenConfigured).toBe(false);

      const logs = warn.mock.calls.map(([line]) => String(line));
      expect(logs.some((line) => line.includes('"event":"search_failed"'))).toBe(true);
      expect(logs.some((line) => line.includes("Tell me about BlessingSkin"))).toBe(false);
    } finally {
      warn.mockRestore();
    }
  });

  it("reports partial source failures as degraded instead of silent emptiness", async () => {
    vi.mocked(loadReferenceSources).mockResolvedValue([
      source("https://github.com/example/armorial/blob/main/docs/good.md"),
      source("https://github.com/example/armorial/blob/main/docs/missing.md"),
    ]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      if (isGitHubSearch(input)) return searchResponse();
      return String(input).endsWith("good.md")
        ? response("# Armorial-Core database\n\nAvailable schema.")
        : new Response("missing", { status: 404 });
    });
    try {
      const chunks = await retrieveRemoteReferences("Armorial-Core database", [], new AbortController().signal, fetcher, null);

      expect(chunks.length).toBeGreaterThan(0);
      const health = getRemoteReferenceHealth();
      expect(health.outcome).toBe("degraded");
      expect(health.failures).toBeGreaterThan(0);
      expect(health.chunks).toBe(chunks.length);
      expect(warn.mock.calls.some(([line]) => String(line).includes('"event":"retrieval_degraded"'))).toBe(true);
    } finally {
      warn.mockRestore();
    }
  });
});
