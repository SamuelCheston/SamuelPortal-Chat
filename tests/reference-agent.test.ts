import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReferenceCache } from "@/lib/reference-cache";
import { tokenize } from "@/lib/text";
import type { ReferenceChunk } from "@/lib/types";

const { generateMock, getResearchModelMock, retrieveRemoteReferencesMock, agentSettings } = vi.hoisted(() => ({
  generateMock: vi.fn(),
  getResearchModelMock: vi.fn(() => ({ modelId: "agent-model" })),
  retrieveRemoteReferencesMock: vi.fn(),
  agentSettings: [] as Array<Record<string, unknown>>,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/model", () => ({ getResearchModel: getResearchModelMock }));
vi.mock("@/lib/remote-references", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/remote-references")>();
  return { ...actual, retrieveRemoteReferences: retrieveRemoteReferencesMock };
});
vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ai")>();
  return {
    ...actual,
    ToolLoopAgent: class {
      constructor(settings: Record<string, unknown>) {
        agentSettings.push(settings);
      }
      generate = generateMock;
    },
  };
});

import { assessLocalRelevance, researchRemoteReferences, selectReferenceChunks } from "@/lib/reference-agent";
import { getReferenceAgentHealth } from "@/lib/reference-agent-status";

function chunk(id: string, content: string, title = id, url = `https://github.com/example/repo/blob/main/${id}.md`): ReferenceChunk {
  return {
    id,
    documentId: "web-source",
    title,
    locator: title,
    url,
    content,
    tokens: tokenize(`${title} ${content}`),
  };
}

function selection(...ids: string[]) {
  return { staticToolCalls: [{ toolName: "selectReferences", input: { references: ids.map((chunkId) => ({ chunkId })) } }] };
}

function selectAfterReading(query: string, ...ids: string[]) {
  return async () => {
    const tools = agentSettings.at(-1)?.tools as {
      searchReferences: { execute: (input: { query: string }) => Promise<unknown> };
      readReference: { execute: (input: { chunkId: string }) => Promise<unknown> };
    };
    await tools.searchReferences.execute({ query });
    await Promise.all(ids.map((chunkId) => tools.readReference.execute({ chunkId })));
    return selection(...ids);
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  agentSettings.length = 0;
  retrieveRemoteReferencesMock.mockResolvedValue([]);
  vi.stubEnv("OPENAI_MODEL", "agent-model");
  vi.stubEnv("OPENAI_API_KEY", "test-key");
  generateMock.mockResolvedValue(selection("remote-2"));
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("reference selection validation", () => {
  it("accepts only known IDs, removes duplicates, and preserves agent order", () => {
    const candidates = [chunk("remote-1", "First"), chunk("remote-2", "Second")];
    expect(selectReferenceChunks(candidates, {
      references: [
        { chunkId: "remote-2" },
        { chunkId: "missing" },
        { chunkId: "remote-2" },
        { chunkId: "remote-1" },
      ],
    }).map(({ id }) => id)).toEqual(["remote-2", "remote-1"]);
  });

  it("rejects malformed selections", () => {
    const candidates = [chunk("remote-1", "First")];
    expect(selectReferenceChunks(candidates, { references: "invalid" })).toEqual([]);
  });

  it("caps each selected chunk at 1500 tokens but defers the total to assembly", () => {
    const candidates = Array.from({ length: 12 }, (_, index) => chunk(`remote-${index}`, String.fromCharCode(97 + index).repeat(7_000)));
    const selected = selectReferenceChunks(candidates, {
      references: candidates.map(({ id }) => ({ chunkId: id })),
    });
    expect(selected.map(({ id }) => id)).toEqual(candidates.map(({ id }) => id));
    expect(selected.every(({ content }) => content.length === 6_000)).toBe(true);
  });

  it("cuts oversized chunks at paragraph boundaries instead of mid-sentence", () => {
    const paragraph = "x".repeat(1_000);
    const candidates = [chunk("remote-0", Array.from({ length: 10 }, () => paragraph).join("\n\n"))];
    const selected = selectReferenceChunks(candidates, {
      references: [{ chunkId: "remote-0" }],
    });
    expect(selected).toHaveLength(1);
    const content = selected[0]?.content || "";
    expect(content.length).toBeLessThanOrEqual(6_000);
    expect(content.split("\n\n").every((part) => part.length === 1_000)).toBe(true);
  });
});

describe("reference research agent", () => {
  it("uses a bounded tool loop with read-only search and selection tools", async () => {
    const candidates = [chunk("remote-1", "OAuth clients use PKCE."), chunk("remote-2", "Database schema details.")];
    generateMock.mockImplementationOnce(selectAfterReading("OAuth", "remote-1"));
    const result = await researchRemoteReferences("How does OAuth work?", [], candidates, new AbortController().signal, { cache: null });

    expect(result.map(({ id }) => id)).toEqual(["remote-1"]);
    expect(getResearchModelMock).toHaveBeenCalledOnce();
    expect(agentSettings[0]?.tools).toEqual(expect.objectContaining({
      searchReferences: expect.any(Object),
      readReference: expect.any(Object),
      selectReferences: expect.any(Object),
    }));
    expect(agentSettings[0]?.tools).not.toHaveProperty("runPython");
    expect(agentSettings[0]?.maxOutputTokens).toBe(800);
    expect(agentSettings[0]?.toolCallConcurrency).toBe(1);
  });

  it("limits tool calls and never reads unknown reference IDs", async () => {
    const candidates = [chunk("remote-1", "OAuth clients use PKCE."), chunk("remote-2", "Database schema details.")];
    generateMock.mockResolvedValue(selection("remote-1"));
    await researchRemoteReferences("OAuth", [], candidates, new AbortController().signal, { cache: null });

    const tools = agentSettings[0]?.tools as {
      searchReferences: { execute: (input: { query: string; limit?: number }) => Promise<unknown> };
      readReference: { execute: (input: { chunkId: string; offset?: number; length?: number }) => Promise<unknown> };
    };
    await expect(tools.readReference.execute({ chunkId: "missing" })).resolves.toEqual({
      chunkId: "missing", error: "UNDISCOVERED_REFERENCE",
    });
    for (let index = 0; index < 7; index += 1) {
      await tools.searchReferences.execute({ query: "OAuth" });
    }
    await expect(tools.searchReferences.execute({ query: "OAuth" })).resolves.toEqual({ error: "TOOL_CALL_LIMIT" });
  });

  it("returns every deterministic fallback candidate when the agent fails", async () => {
    const candidates = Array.from({ length: 10 }, (_, index) => chunk(`remote-${index}`, `Evidence ${index}`));
    generateMock.mockRejectedValue(new Error("provider unavailable"));

    const result = await researchRemoteReferences("Evidence", [], candidates, new AbortController().signal, { cache: null });

    expect(result).toHaveLength(10);
    expect(result[0]?.id).toBe("remote-0");
  });

  it("keeps a model-led comparison grounded in the side it actually read", async () => {
    const candidates = [
      chunk("armorial-1", "Armorial identity core.", "Armorial", "https://github.com/CoreMatch/Armorial-Core/blob/main/README.md"),
      chunk("blessing-1", "BlessingSkin is an independent texture server with player profiles.", "BlessingSkin", "https://github.com/bs-community/blessing-skin-server/blob/main/README.md"),
    ];
    generateMock.mockImplementationOnce(selectAfterReading("Armorial", "armorial-1"));

    const result = await researchRemoteReferences("Compare Armorial and BlessingSkin", [], candidates, new AbortController().signal, { cache: null });

    expect(result.map(({ id }) => id)).toEqual(["armorial-1"]);
    expect(generateMock.mock.calls[0]?.[0].prompt).toContain("select evidence for every named project");
  });

  it("prefers informative first-party chunks over migration mentions and navigation links", async () => {
    const candidates = [
      chunk("armorial-1", "Armorial identity core.", "Armorial", "https://github.com/CoreMatch/Armorial-Core/blob/main/README.md"),
      chunk("bs2ha-1", "Migrate BlessingSkin databases to Armorial.", "BS2HA", "https://github.com/CoreMatch/BS2HA/blob/main/README.md"),
      chunk("blessing-nav", "- English - Simplified Chinese", "BlessingSkin README", "https://github.com/bs-community/blessing-skin-server/blob/main/README.md"),
      chunk("blessing-overview", "Blessing Skin is a web application where you can upload, manage and share custom skins and capes.", "BlessingSkin README", "https://github.com/bs-community/blessing-skin-server/blob/main/README.md"),
      chunk("blessing-features", "## Features\n\nA fully functional skin hosting service with a visual page for user, player and texture management.", "BlessingSkin README", "https://github.com/bs-community/blessing-skin-server/blob/main/README.md"),
    ];
    generateMock.mockImplementationOnce(selectAfterReading(
      "Armorial BlessingSkin upload player texture", "blessing-overview", "blessing-features", "armorial-1",
    ));

    const result = await researchRemoteReferences("Compare Armorial and BlessingSkin", [], candidates, new AbortController().signal, { cache: null });

    expect(result.slice(0, 2).map(({ id }) => id)).toEqual(expect.arrayContaining(["blessing-overview", "blessing-features"]));
    expect(result.map(({ id }) => id)).not.toContain("blessing-nav");
    expect(result.map(({ content }) => content).join("\n")).toContain("upload, manage and share");
  });

  it("keeps fallback evidence diverse across repositories", async () => {
    const candidates = [
      ...Array.from({ length: 6 }, (_, index) => chunk(`armorial-${index}`, `Armorial ${index}`, "Armorial", "https://github.com/CoreMatch/Armorial-Core/blob/main/README.md")),
      chunk("blessing-1", "BlessingSkin evidence", "BlessingSkin", "https://github.com/bs-community/blessing-skin-server/blob/main/README.md"),
      chunk("blessing-2", "More BlessingSkin evidence", "BlessingSkin", "https://github.com/bs-community/blessing-skin-server/blob/main/README.md"),
    ];
    const result = await researchRemoteReferences("Compare Armorial and BlessingSkin", [], candidates, new AbortController().signal, {
      cache: null,
      enabled: false,
    });

    expect(result.map(({ id }) => id)).toEqual([
      "armorial-0", "blessing-1", "armorial-1", "blessing-2", "armorial-2", "armorial-3", "armorial-4", "armorial-5",
    ]);
  });

  it("keeps the project overview when no deep document matches the question", async () => {
    const overview = chunk("readme", "Armorial identity core.", "Armorial-Core README", "https://github.com/example/armorial");
    const deep = chunk("adr-2", "The core implements four second factors.", "Decision", "https://raw.githubusercontent.com/example/armorial/main/knowledge/0002-second-factors.md");

    const result = await researchRemoteReferences("Armorial-Core 支持哪几类第二因子？", [], [overview, deep], new AbortController().signal, {
      cache: null,
      enabled: false,
    });

    expect(result.map(({ id }) => id)).toEqual(["readme"]);
  });

  it("falls back when the agent selects no valid evidence", async () => {
    const candidates = [chunk("remote-1", "First"), chunk("remote-2", "Second")];
    generateMock.mockResolvedValue(selection("missing"));

    const result = await researchRemoteReferences("Evidence", [], candidates, new AbortController().signal, { cache: null });

    expect(result.map(({ id }) => id)).toEqual(["remote-1", "remote-2"]);
  });

  it("uses the dedicated research model configuration", async () => {
    vi.stubEnv("RESEARCH_OPENAI_BASE_URL", "https://research.example.com/v1");
    vi.stubEnv("RESEARCH_OPENAI_API_KEY", "research-key");
    vi.stubEnv("RESEARCH_OPENAI_MODEL", "research-model");
    const candidates = [chunk("remote-1", "First"), chunk("remote-2", "Second")];

    await researchRemoteReferences("Evidence", [], candidates, new AbortController().signal, { cache: null });

    expect(getResearchModelMock).toHaveBeenCalledWith({
      baseUrl: "https://research.example.com/v1",
      apiKey: "research-key",
      model: "research-model",
      configured: true,
    });
  });

  it("skips the model when research is disabled", async () => {
    const candidates = [chunk("remote-1", "First"), chunk("remote-2", "Second")];
    const result = await researchRemoteReferences("Evidence", [], candidates, new AbortController().signal, {
      cache: null,
      enabled: false,
    });

    expect(result.map(({ id }) => id)).toEqual(["remote-1", "remote-2"]);
    expect(getResearchModelMock).not.toHaveBeenCalled();
  });

  it("caches selected IDs without storing the raw question", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "portal-reference-agent-"));
    const cache = new ReferenceCache(directory);
    const candidates = [chunk("remote-1", "First"), chunk("remote-2", "Second")];
    try {
      generateMock.mockImplementationOnce(selectAfterReading("Second", "remote-2"));
      const first = await researchRemoteReferences("Secret raw question", [], candidates, new AbortController().signal, { cache });
      const second = await researchRemoteReferences("Secret raw question", [], candidates, new AbortController().signal, { cache });

      expect(second).toEqual(first);
      expect(generateMock).toHaveBeenCalledOnce();
      const files = await readdir(directory);
      const cachedText = (await Promise.all(files.map((file) => readFile(path.join(directory, file), "utf8")))).join("\n");
      expect(cachedText).toContain("remote-2");
      expect(cachedText).not.toContain("Secret raw question");

      vi.stubEnv("RESEARCH_OPENAI_MODEL", "other-research-model");
      generateMock.mockImplementationOnce(selectAfterReading("First", "remote-1"));
      const afterSwitch = await researchRemoteReferences("Secret raw question", [], candidates, new AbortController().signal, { cache });
      expect(afterSwitch.map(({ id }) => id)).toEqual(["remote-1"]);
      expect(generateMock).toHaveBeenCalledTimes(2);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("propagates request cancellation", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(researchRemoteReferences("Evidence", [], [chunk("remote-1", "First")], controller.signal, { cache: null }))
      .rejects.toThrow("Aborted");
    expect(getResearchModelMock).not.toHaveBeenCalled();
  });
});

describe("weak local evidence", () => {
  it("treats surface-only word matches as weak", () => {
    const local = [chunk("local-1", "Armorial identity", "Armorial")];
    const relevance = assessLocalRelevance("Armorial identity", local);
    expect(relevance.level).toBe("weak");
    expect(relevance.coverage).toBe(1);
    expect(relevance.answerBearingChunks).toBe(0);
  });

  it("forces remote retrieval and an active-search prompt when local evidence is weak", async () => {
    const local = [chunk("local-1", "Armorial identity", "Armorial")];
    retrieveRemoteReferencesMock.mockResolvedValue([
      chunk("remote-1", "Armorial Core provides OAuth identity services for Minecraft players."),
      chunk("remote-2", "Armorial Core also stores player profiles."),
    ]);
    generateMock.mockImplementationOnce(selectAfterReading("Armorial", "remote-1"));

    const result = await researchRemoteReferences("Armorial identity", local, [], new AbortController().signal, { cache: null });

    expect(retrieveRemoteReferencesMock).toHaveBeenCalledOnce();
    expect(retrieveRemoteReferencesMock.mock.calls[0]?.[0]).toBe("Armorial identity");
    expect(retrieveRemoteReferencesMock.mock.calls[0]?.[1]).toEqual([]);
    expect(generateMock).toHaveBeenCalledOnce();
    const prompt = generateMock.mock.calls[0]?.[0].prompt as string;
    expect(prompt).toContain("MUST actively search");
    expect(prompt).toContain("searchReferences");
    expect(prompt).not.toContain("<local_context>");
    expect(result.map(({ id }) => id)).toEqual(["remote-1"]);
    expect(getReferenceAgentHealth().last).toMatchObject({
      localRelevance: "weak",
      forcedRetrieval: true,
      modelInvoked: true,
      candidates: 2,
      selectedChunks: 1,
    });
  });

  it("hands every retrieved chunk to the agent instead of stopping at eight", async () => {
    const candidates = Array.from({ length: 20 }, (_, index) => chunk(`remote-${index}`, `Evidence ${index} `.repeat(20)));
    generateMock.mockResolvedValue(selection(...candidates.map(({ id }) => id)));

    const result = await researchRemoteReferences("Evidence", [], candidates, new AbortController().signal, { cache: null });

    expect(result.map(({ id }) => id)).toEqual(candidates.map(({ id }) => id));
    expect(result).toHaveLength(20);
  });

  it("records actual chunk and character counts in the log and health state", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      const candidates = [
        chunk("remote-1", "Evidence one ".repeat(50)),
        chunk("remote-2", "Evidence two ".repeat(50)),
      ];
      generateMock.mockResolvedValue(selection("remote-1", "remote-2"));

      const result = await researchRemoteReferences("Evidence", [], candidates, new AbortController().signal, { cache: null });

      const selectedChars = result.reduce((total, { content }) => total + content.length, 0);
      const health = getReferenceAgentHealth();
      expect(health.last?.candidates).toBe(2);
      expect(health.last?.selectedChunks).toBe(2);
      expect(health.last?.selectedChars).toBe(selectedChars);
      const summary = info.mock.calls
        .map((args) => args.map((arg) => String(arg)).join(" "))
        .find((line) => line.includes("\"research_complete\""));
      expect(summary).toContain("\"selectedChunks\":2");
      expect(summary).toContain(`"selectedChars":${selectedChars}`);
    } finally {
      info.mockRestore();
    }
  });
});
