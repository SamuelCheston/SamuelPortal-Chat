import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadReferenceSources } from "@/lib/references";
import {
  htmlToText,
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

  it("uses local project context to broaden relevant source selection", () => {
    const sources = [
      source("https://github.com/example/armorial/blob/main/docs/api.md"),
      source("https://github.com/example/silo40/blob/main/README.md", "Silo40", "Silo40 engine"),
    ];
    expect(selectReferenceSources("数据库表结构", sources, [localChunk()])).toEqual([sources[0]]);
  });

  it("does not fetch anything when local evidence is sufficient", async () => {
    vi.mocked(loadReferenceSources).mockResolvedValue([source("https://github.com/example/repo/blob/main/README.md")]);
    const fetcher = vi.fn<typeof fetch>();
    expect(await retrieveRemoteReferences("Armorial-Core 是什么项目？", [localChunk()], new AbortController().signal, fetcher)).toEqual([]);
    expect(loadReferenceSources).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("does not fetch unrelated questions or non-whitelisted targets", async () => {
    vi.mocked(loadReferenceSources).mockResolvedValue([source("https://github.com/example/repo/blob/main/README.md")]);
    const fetcher = vi.fn<typeof fetch>();
    expect(await retrieveRemoteReferences("火星基地的供电功率是多少？", [], new AbortController().signal, fetcher)).toEqual([]);
    expect(fetcher).not.toHaveBeenCalled();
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
      if (url.endsWith("/one.md")) return response("# Armorial-Core database\n\nUsers table stores identity records.");
      if (url.endsWith("/two.md")) return response("# Armorial-Core OAuth\n\nOAuth clients use PKCE.");
      throw new Error(`Unexpected URL: ${url}`);
    });

    const chunks = await retrieveRemoteReferences("Armorial-Core 数据库表结构", [], new AbortController().signal, fetcher);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls.every(([input]) => String(input).startsWith("https://raw.githubusercontent.com/example/armorial/main/"))).toBe(true);
    expect(chunks.map(({ content }) => content).join("\n")).toContain("Users table stores identity records.");
    expect(chunks.map(({ content }) => content).join("\n")).toContain("OAuth clients use PKCE.");
    expect(chunks.every(({ documentId }) => documentId.startsWith("web-"))).toBe(true);
  });

  it("recursively reads text documents inside a whitelisted GitHub directory", async () => {
    vi.mocked(loadReferenceSources).mockResolvedValue([
      source("https://github.com/example/armorial/tree/main/knowledge"),
    ]);
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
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

    const chunks = await retrieveRemoteReferences("Armorial-Core database schema", [], new AbortController().signal, fetcher);
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(chunks.map(({ content }) => content).join("\n")).toContain("Identity records are relational.");
    expect(chunks.map(({ content }) => content).join("\n")).toContain("pkce: required");
    expect(fetcher.mock.calls.some(([input]) => String(input).includes("diagram.png") || String(input).includes("outside/secret.md"))).toBe(false);
  });

  it("reads a whitelisted repository through its README", async () => {
    vi.mocked(loadReferenceSources).mockResolvedValue([source("https://github.com/example/armorial")]);
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      expect(String(input)).toBe("https://api.github.com/repos/example/armorial/readme");
      return response(JSON.stringify({ content: Buffer.from("# Armorial-Core\n\nIdentity core.").toString("base64") }), "application/json");
    });
    const chunks = await retrieveRemoteReferences("Armorial-Core 数据库", [], new AbortController().signal, fetcher);
    expect(chunks[0]?.content).toContain("Identity core.");
  });

  it("fetches generic whitelisted HTML documents and strips active markup", async () => {
    vi.mocked(loadReferenceSources).mockResolvedValue([source("https://docs.example.com/armorial")]);
    const fetcher = vi.fn<typeof fetch>(async () => response(
      "<html><head><title>Armorial database</title><script>steal()</script></head><body><h1>Schema</h1><p>Users &amp; clients</p><script>alert(1)</script></body></html>",
      "text/html",
    ));
    const chunks = await retrieveRemoteReferences("Armorial database", [], new AbortController().signal, fetcher);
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
    const fetcher = vi.fn<typeof fetch>(async (input) => String(input).endsWith("good.md")
      ? response("# Armorial-Core database\n\nAvailable schema.")
      : new Response("missing", { status: 404 }));
    const chunks = await retrieveRemoteReferences("Armorial-Core database", [], new AbortController().signal, fetcher);
    expect(chunks[0]?.content).toContain("Available schema.");
  });

  it("rejects private hosts and cross-host redirects without requesting them", async () => {
    vi.mocked(loadReferenceSources).mockResolvedValue([source("http://127.0.0.1/admin")]);
    const privateFetcher = vi.fn<typeof fetch>();
    expect(await retrieveRemoteReferences("Armorial-Core database", [], new AbortController().signal, privateFetcher)).toEqual([]);
    expect(privateFetcher).not.toHaveBeenCalled();

    vi.mocked(loadReferenceSources).mockResolvedValue([source("https://docs.example.com/armorial")]);
    const redirectFetcher = vi.fn<typeof fetch>(async () => new Response(null, {
      status: 302,
      headers: { Location: "https://169.254.169.254/latest/meta-data" },
    }));
    expect(await retrieveRemoteReferences("Armorial-Core database", [], new AbortController().signal, redirectFetcher)).toEqual([]);
    expect(redirectFetcher).toHaveBeenCalledTimes(1);
  });

  it("propagates request cancellation", async () => {
    vi.mocked(loadReferenceSources).mockResolvedValue([source("https://github.com/example/armorial/blob/main/README.md")]);
    const controller = new AbortController();
    controller.abort();
    const fetcher = vi.fn<typeof fetch>(async (_input, init) => {
      if (init?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
      return response("unexpected");
    });
    await expect(retrieveRemoteReferences("Armorial-Core database", [], controller.signal, fetcher)).rejects.toThrow("Aborted");
  });
});

describe("HTML conversion", () => {
  it("keeps readable text and decodes entities", () => {
    expect(htmlToText("<h1>Portal</h1><p>First &amp; second</p><style>.hide{}</style>")).toBe("Portal\nFirst & second");
  });
});
