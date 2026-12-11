import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  createChatResponseMock,
  assertPublicModelTargetMock,
  getModelMock,
  retrieveReferencesMock,
  retrieveFocusedReferenceMock,
  retrieveRemoteReferencesMock,
  retrieveProactiveReferencesMock,
  researchRemoteReferencesMock,
} = vi.hoisted(() => ({
  createChatResponseMock: vi.fn(),
  assertPublicModelTargetMock: vi.fn(async () => undefined),
  getModelMock: vi.fn(() => ({})),
  retrieveReferencesMock: vi.fn(),
  retrieveFocusedReferenceMock: vi.fn(),
  retrieveRemoteReferencesMock: vi.fn(),
  retrieveProactiveReferencesMock: vi.fn(),
  researchRemoteReferencesMock: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("next-intl/server", () => ({
  getLocale: async () => "en",
  getTranslations: async () => (key: string) => key,
}));
vi.mock("@/lib/chat-response", () => ({ createChatResponse: createChatResponseMock }));
vi.mock("@/lib/model", () => ({ getModel: getModelMock }));
vi.mock("@/lib/model-target", () => ({ assertPublicModelTarget: assertPublicModelTargetMock }));
vi.mock("@/lib/skills", () => ({ loadFixedSkill: async () => ({}) }));
vi.mock("@/lib/references", () => ({ loadReferenceCorpus: async () => [] }));
vi.mock("@/lib/retrieval", () => ({
  contextualizeQuery: (question: string) => question,
  retrieveReferences: retrieveReferencesMock,
  retrieveFocusedReference: retrieveFocusedReferenceMock,
}));
vi.mock("@/lib/remote-references", () => ({ retrieveRemoteReferences: retrieveRemoteReferencesMock }));
vi.mock("@/lib/proactive-retrieval", () => ({
  retrieveProactiveReferences: retrieveProactiveReferencesMock,
  selectLocalEvidence: vi.fn((_question, local) => local),
  filterGenericRemoteChunks: vi.fn((_question, _local, chunks) => chunks),
}));
vi.mock("@/lib/reference-agent", () => ({ researchRemoteReferences: researchRemoteReferencesMock }));

import { POST } from "@/app/api/chat/route";
import { InvalidModelConfigError } from "@/lib/model-config";
import type { ReferenceChunk } from "@/lib/types";

function request(body: unknown): Request {
  return new Request("https://portal.example.com/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": `test-${Math.random()}` },
    body: JSON.stringify(body),
  });
}

const messages = [{ id: "u1", role: "user", parts: [{ type: "text", text: "Hello" }] }];

describe("chat API custom model relay", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    createChatResponseMock.mockResolvedValue(new Response("ok", { headers: { "Cache-Control": "no-store" } }));
    retrieveReferencesMock.mockReturnValue({ chunks: [] });
    retrieveFocusedReferenceMock.mockReturnValue(undefined);
    retrieveRemoteReferencesMock.mockResolvedValue([]);
    retrieveProactiveReferencesMock.mockResolvedValue([]);
    researchRemoteReferencesMock.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("passes focused canonical evidence directly to the answer model", async () => {
    const evidence = { id: "health", content: "HTTP 500 with ok: false" };
    retrieveFocusedReferenceMock.mockReturnValueOnce(evidence);
    const question = "When does /api/health return 500?";
    const response = await POST(request({ messages: [{ ...messages[0], parts: [{ type: "text", text: question }] }] }));

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("ok");
    expect(createChatResponseMock).toHaveBeenCalledWith(expect.objectContaining({ chunks: [evidence], question }));
    expect(retrieveRemoteReferencesMock).not.toHaveBeenCalled();
    expect(researchRemoteReferencesMock).not.toHaveBeenCalled();
  });

  it("sanitizes browser settings and passes them only to the response builder", async () => {
    const response = await POST(request({
      messages: [{ ...messages[0], metadata: { modelConfig: { apiKey: "history-key" } } }],
      modelConfig: {
        baseUrl: "https://custom.example.com/v1/",
        apiKey: "browser-key",
        model: "custom-model",
        temperature: 0.5,
        maxOutputTokens: 1000,
      },
    }));

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(assertPublicModelTargetMock).toHaveBeenCalledWith("https://custom.example.com/v1");
    expect(createChatResponseMock).toHaveBeenCalledWith(expect.objectContaining({
      messages: [messages[0]],
      modelConfig: {
        baseUrl: "https://custom.example.com/v1",
        apiKey: "browser-key",
        model: "custom-model",
        temperature: 0.5,
        maxOutputTokens: 1000,
      },
    }));
  });

  it("rejects unsafe custom targets without exposing configuration values", async () => {
    assertPublicModelTargetMock.mockRejectedValueOnce(new InvalidModelConfigError());
    const response = await POST(request({ messages, modelConfig: { baseUrl: "https://private.example.com/v1", apiKey: "secret-value" } }));
    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.text()).not.toContain("secret-value");
    expect(createChatResponseMock).not.toHaveBeenCalled();
  });

  it("uses no-store errors for malformed configuration", async () => {
    const response = await POST(request({ messages, modelConfig: { baseUrl: "http://localhost/v1" } }));
    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ error: "invalidModelConfig" });
  });

  it("retrieves external evidence before answering a project comparison", async () => {
    const question = "armorial和 blessingskin的区别是什么？";
    const external: ReferenceChunk = {
      id: "blessingskin-readme",
      documentId: "web-blessingskin",
      title: "BlessingSkin README",
      locator: "Overview",
      content: "BlessingSkin is an independent Minecraft skin and texture server.",
      tokens: ["blessingskin", "minecraft", "skin", "texture", "server"],
    };
    retrieveRemoteReferencesMock.mockResolvedValue([external]);
    researchRemoteReferencesMock.mockResolvedValue([external]);

    const response = await POST(request({
      messages: [{ id: "u1", role: "user", parts: [{ type: "text", text: question }] }],
    }));

    expect(response.status).toBe(200);
    expect(retrieveRemoteReferencesMock).toHaveBeenCalledWith(question, [], expect.any(AbortSignal));
    expect(createChatResponseMock).toHaveBeenCalledWith(expect.objectContaining({ chunks: [external] }));
  });

  it("merges local evidence with the research agent's selected remote evidence", async () => {
    const local: ReferenceChunk = {
      id: "local-1",
      documentId: "projects",
      title: "Projects",
      locator: "Overview",
      content: "Local project overview.",
      tokens: ["local", "project"],
    };
    const remote: ReferenceChunk = {
      id: "remote-1",
      documentId: "web-source",
      title: "Remote documentation",
      locator: "Details",
      content: "Remote implementation details.",
      tokens: ["remote", "implementation"],
    };
    const selected: ReferenceChunk = { ...remote, id: "remote-2", content: "Selected remote evidence." };
    retrieveReferencesMock.mockReturnValue({ chunks: [local] });
    retrieveRemoteReferencesMock.mockResolvedValue([remote]);
    researchRemoteReferencesMock.mockResolvedValue([selected]);

    const response = await POST(request({ messages }));

    expect(response.status).toBe(200);
    expect(researchRemoteReferencesMock).toHaveBeenCalledWith(
      "Hello",
      [local],
      [remote],
      expect.any(AbortSignal),
      { enabled: true, corpus: [] },
    );
    expect(createChatResponseMock).toHaveBeenCalledWith(expect.objectContaining({ chunks: [local, selected] }));
  });

  it("keeps visitor model settings scoped to the final answer", async () => {
    const remote: ReferenceChunk = {
      id: "remote-1",
      documentId: "web-source",
      title: "Remote documentation",
      locator: "Details",
      content: "Remote implementation details.",
      tokens: ["remote", "implementation"],
    };
    retrieveRemoteReferencesMock.mockResolvedValue([remote]);
    researchRemoteReferencesMock.mockResolvedValue([remote]);

    const response = await POST(request({
      messages,
      modelConfig: { model: "visitor-model" },
    }));

    expect(response.status).toBe(200);
    expect(researchRemoteReferencesMock).toHaveBeenCalledWith(
      "Hello",
      [],
      [remote],
      expect.any(AbortSignal),
      { enabled: true, corpus: [] },
    );
    expect(createChatResponseMock).toHaveBeenCalledWith(expect.objectContaining({
      modelConfig: expect.objectContaining({ model: "visitor-model" }),
    }));
  });

  it("stays fully offline in mock mode without a visitor model", async () => {
    vi.stubEnv("MOCK_MODEL", "true");

    const response = await POST(request({ messages }));

    expect(response.status).toBe(200);
    expect(retrieveRemoteReferencesMock).not.toHaveBeenCalled();
    expect(getModelMock).not.toHaveBeenCalled();
    expect(researchRemoteReferencesMock).toHaveBeenCalledWith(
      "Hello",
      [],
      [],
      expect.any(AbortSignal),
      { enabled: false, corpus: [] },
    );
  });
});
