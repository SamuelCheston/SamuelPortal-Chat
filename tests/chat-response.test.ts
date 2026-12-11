import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyModelApiConfig, sanitizeModelApiConfig } from "@/lib/model-config";

const { streamTextMock, getModelMock, isMockModelEnabledMock, responseMock } = vi.hoisted(() => ({
  streamTextMock: vi.fn(() => ({ stream: "model-stream" })),
  getModelMock: vi.fn(() => ({ modelId: "test-model" })),
  isMockModelEnabledMock: vi.fn(() => false),
  responseMock: vi.fn((options: { headers: HeadersInit }) => new Response("stream", { headers: options.headers })),
}));

vi.mock("server-only", () => ({}));
vi.mock("ai", () => ({
  streamText: streamTextMock,
  convertToModelMessages: vi.fn(async () => []),
  createUIMessageStream: vi.fn(() => ({})),
  createUIMessageStreamResponse: responseMock,
  toUIMessageStream: vi.fn(() => ({})),
}));
vi.mock("next-intl", () => ({
  createTranslator: () => (key: string) => key,
}));
vi.mock("@/lib/model", () => ({ getModel: getModelMock, isMockModelEnabled: isMockModelEnabledMock }));
vi.mock("@/lib/prompt", () => ({
  buildSystemPrompt: () => "system",
  buildReferenceContext: () => "reference context",
}));

import { createChatResponse } from "@/lib/chat-response";

const messages = [{ id: "u1", role: "user" as const, parts: [{ type: "text" as const, text: "Hello" }] }];
const base = {
  messages,
  question: "Hello",
  chunks: [],
  locale: "en" as const,
  signal: new AbortController().signal,
  skill: {} as never,
};

describe("chat model response", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isMockModelEnabledMock.mockReturnValue(false);
  });

  it("passes request-scoped generation parameters and disables response caching", async () => {
    const modelConfig = sanitizeModelApiConfig({ model: "custom", temperature: 0.8, maxOutputTokens: 900 });
    const response = await createChatResponse({ ...base, modelConfig });

    expect(getModelMock).toHaveBeenCalledWith(modelConfig);
    expect(streamTextMock).toHaveBeenCalledWith(expect.objectContaining({
      model: { modelId: "test-model" },
      temperature: 0.8,
      maxOutputTokens: 900,
      abortSignal: base.signal,
    }));
    expect(responseMock).toHaveBeenCalledWith(expect.objectContaining({
      headers: { "Cache-Control": "no-store" },
    }));
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("lets explicit browser settings override the development mock", async () => {
    isMockModelEnabledMock.mockReturnValue(true);
    const modelConfig = sanitizeModelApiConfig({ model: "custom" });
    await createChatResponse({ ...base, modelConfig });
    expect(streamTextMock).toHaveBeenCalledOnce();
    expect(getModelMock).toHaveBeenCalledWith(modelConfig);
  });

  it.each([
    ["high", { openaiCompatible: { enable_thinking: true } }],
    ["low", { openaiCompatible: { enable_thinking: false } }],
    [undefined, undefined],
  ] as const)("maps %s effort to the selected SiliconFlow model", async (reasoningEffort, providerOptions) => {
    const modelConfig = sanitizeModelApiConfig({ baseUrl: "https://api.siliconflow.cn/v1", model: "Qwen/Qwen3.5-4B" });
    await createChatResponse({ ...base, modelConfig, reasoningEffort });

    expect(streamTextMock).toHaveBeenCalledWith(expect.objectContaining({ providerOptions }));
  });

  it("omits reasoning options for an unsupported provider", async () => {
    const modelConfig = sanitizeModelApiConfig({ baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" });
    await createChatResponse({ ...base, modelConfig, reasoningEffort: "high" });

    expect(streamTextMock).toHaveBeenCalledWith(expect.objectContaining({ providerOptions: undefined }));
  });

  it("keeps mock mode when no browser override exists", async () => {
    isMockModelEnabledMock.mockReturnValue(true);
    const response = await createChatResponse({ ...base, modelConfig: emptyModelApiConfig() });
    expect(streamTextMock).not.toHaveBeenCalled();
    expect(getModelMock).not.toHaveBeenCalled();
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });
});
