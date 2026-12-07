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

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("OPENAI_MODEL", "mock-agent-model");
  vi.stubEnv("OPENAI_API_KEY", "test-key");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("reference agent SDK integration", () => {
  it("stops on the structured selection tool and returns the chosen candidate", async () => {
    const model = new MockLanguageModelV3({
      doGenerate: {
        content: [{
          type: "tool-call",
          toolCallId: "select-1",
          toolName: "selectReferences",
          input: JSON.stringify({ references: [{ chunkId: "remote-2", relevance: "Direct evidence" }] }),
        }],
        finishReason: { unified: "stop", raw: "stop" },
        usage: {
          inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 5, text: 5, reasoning: 0 },
        },
        warnings: [],
      },
    });
    getResearchModelMock.mockReturnValue(model);
    const candidates = [chunk("remote-1", "Background evidence."), chunk("remote-2", "Direct answer evidence.")];

    const result = await researchRemoteReferences("What is the answer?", [], candidates, new AbortController().signal, { cache: null });

    expect(result.map(({ id }) => id)).toEqual(["remote-2"]);
    expect(model.doGenerateCalls).toHaveLength(1);
  });
});
