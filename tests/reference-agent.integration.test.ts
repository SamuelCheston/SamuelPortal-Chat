import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockLanguageModelV3 } from "ai/test";
import { tokenize } from "@/lib/text";
import type { ReferenceChunk } from "@/lib/types";

const { getResearchModelMock } = vi.hoisted(() => ({
  getResearchModelMock: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/model", () => ({ getResearchModel: getResearchModelMock }));

import { researchRemoteReferences } from "@/lib/reference-agent";
import { getReferenceAgentHealth } from "@/lib/reference-agent-status";
import type { ReferenceCache } from "@/lib/reference-cache";

function chunk(id: string, content: string): ReferenceChunk {
  return {
    id,
    documentId: "web-source",
    title: id,
    locator: id,
    content,
    tokens: tokenize(content),
  };
}

function toolCall(toolName: string, input: object) {
  return {
    content: [{ type: "tool-call" as const, toolCallId: toolName, toolName, input: JSON.stringify(input) }],
    finishReason: { unified: "tool-calls" as const, raw: "tool-calls" },
    usage: {
      inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 5, text: 5, reasoning: 0 },
    },
    warnings: [],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("OPENAI_MODEL", "mock-agent-model");
  vi.stubEnv("OPENAI_API_KEY", "test-key");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("reference agent SDK integration", () => {
  it("reserves the fifth step for selecting inspected references", async () => {
    const model = new MockLanguageModelV3({ doGenerate: [
      toolCall("searchReferences", { query: "evidence" }),
      toolCall("readReference", { chunkId: "remote-1", relatedChunkIds: ["remote-2"] }),
      toolCall("searchReferences", { query: "answer" }),
      toolCall("readReference", { chunkId: "remote-1" }),
      toolCall("selectReferences", { references: [
        { chunkId: "unread" }, { chunkId: "remote-2", relevance: "Direct evidence" },
      ] }),
    ] });
    getResearchModelMock.mockReturnValue(model);
    const candidates = [
      chunk("remote-1", "Background evidence."),
      chunk("remote-2", "Direct answer evidence."),
      chunk("unread", "Other evidence."),
    ];

    const result = await researchRemoteReferences("What is the answer?", [], candidates, new AbortController().signal, { cache: null });

    expect(result.map(({ id }) => id)).toEqual(["remote-2"]);
    expect(model.doGenerateCalls).toHaveLength(5);
    expect(model.doGenerateCalls[4].toolChoice).toEqual({ type: "tool", toolName: "selectReferences" });
    expect(getReferenceAgentHealth().last).toMatchObject({ source: "model", fallbackReason: null, toolChainCompleted: true });
  });

  it("counts a completed tool chain only after discovering and reading the selected reference", async () => {
    const model = new MockLanguageModelV3({ doGenerate: [
      toolCall("searchReferences", { query: "answer" }),
      toolCall("readReference", { chunkId: "remote-2" }),
      toolCall("selectReferences", { references: [{ chunkId: "remote-2" }] }),
    ] });
    getResearchModelMock.mockReturnValue(model);
    const candidates = [chunk("remote-1", "Background evidence."), chunk("remote-2", "Direct answer evidence.")];
    const before = getReferenceAgentHealth().completedToolChains;

    const result = await researchRemoteReferences("What is the answer?", [], candidates, new AbortController().signal, { cache: null });

    expect(result.map(({ id }) => id)).toEqual(["remote-2"]);
    expect(model.doGenerateCalls).toHaveLength(3);
    expect(getReferenceAgentHealth()).toMatchObject({
      completedToolChains: before + 1,
      last: { source: "model", fallbackReason: null, toolChainCompleted: true },
    });
  });

  it("labels rule fallback even when the selection is subsequently reused from cache", async () => {
    const model = new MockLanguageModelV3({ doGenerate: [
      toolCall("searchReferences", { query: "answer" }),
      toolCall("readReference", { chunkId: "remote-2" }),
      toolCall("selectReferences", { references: [{ chunkId: "remote-1" }] }),
    ] });
    getResearchModelMock.mockReturnValue(model);
    let stored: unknown;
    const cache = {
      get: vi.fn(async () => stored),
      set: vi.fn(async (_key: string, value: unknown) => { stored = value; }),
    } as unknown as ReferenceCache;
    const candidates = [chunk("remote-1", "Background evidence."), chunk("remote-2", "Direct answer evidence.")];
    const signal = new AbortController().signal;

    const first = await researchRemoteReferences("What is the answer?", [], candidates, signal, { cache });
    expect(getReferenceAgentHealth().last).toMatchObject({ source: "rules", fallbackReason: "no-selection", toolChainCompleted: false });

    const cached = await researchRemoteReferences("What is the answer?", [], candidates, signal, { cache });
    expect(cached).toEqual(first);
    expect(model.doGenerateCalls).toHaveLength(3);
    expect(getReferenceAgentHealth().last).toMatchObject({ source: "cache", fallbackReason: "no-selection", toolChainCompleted: null });
  });
});
