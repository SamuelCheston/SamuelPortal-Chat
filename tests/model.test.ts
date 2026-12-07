import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sanitizeModelApiConfig } from "@/lib/model-config";

const { createProviderMock, providerMock, guardedFetchMock } = vi.hoisted(() => {
  const providerMock = vi.fn((modelId: string) => ({ modelId }));
  return {
    providerMock,
    createProviderMock: vi.fn(() => providerMock),
    guardedFetchMock: vi.fn(() => "guarded-fetch"),
  };
});

vi.mock("server-only", () => ({}));
vi.mock("@ai-sdk/openai-compatible", () => ({ createOpenAICompatible: createProviderMock }));
vi.mock("@/lib/model-target", () => ({ createGuardedModelFetch: guardedFetchMock }));

import { getModel, getResearchModel } from "@/lib/model";

describe("request-scoped model provider", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("OPENAI_API_KEY", "server-key");
    vi.stubEnv("OPENAI_BASE_URL", "https://server.example.com/v1");
    vi.stubEnv("OPENAI_MODEL", "server-model");
    vi.stubEnv("RESEARCH_OPENAI_API_KEY", "");
    vi.stubEnv("RESEARCH_OPENAI_BASE_URL", "");
    vi.stubEnv("RESEARCH_OPENAI_MODEL", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("uses server defaults without custom configuration", () => {
    expect(getModel()).toEqual({ modelId: "server-model" });
    expect(createProviderMock).toHaveBeenCalledWith({
      name: "openai-compatible",
      apiKey: "server-key",
      baseURL: "https://server.example.com/v1",
      fetch: undefined,
      includeUsage: true,
    });
    expect(guardedFetchMock).not.toHaveBeenCalled();
  });

  it("uses browser configuration only for the current provider", () => {
    const config = sanitizeModelApiConfig({
      baseUrl: "https://custom.example.com/v1",
      apiKey: "browser-key",
      model: "custom-model",
    });
    expect(getModel(config)).toEqual({ modelId: "custom-model" });
    expect(createProviderMock).toHaveBeenLastCalledWith(expect.objectContaining({
      apiKey: "browser-key",
      baseURL: "https://custom.example.com/v1",
      fetch: "guarded-fetch",
    }));
    expect(guardedFetchMock).toHaveBeenCalledOnce();

    expect(getModel()).toEqual({ modelId: "server-model" });
    expect(createProviderMock).toHaveBeenLastCalledWith(expect.objectContaining({
      apiKey: "server-key",
      baseURL: "https://server.example.com/v1",
      fetch: undefined,
    }));
    expect(process.env.OPENAI_API_KEY).toBe("server-key");
    expect(process.env.OPENAI_BASE_URL).toBe("https://server.example.com/v1");
    expect(process.env.OPENAI_MODEL).toBe("server-model");
  });

  it("shares the server source until a research model is configured", () => {
    expect(getResearchModel()).toEqual(getModel());
    expect(createProviderMock.mock.calls[0]).toEqual(createProviderMock.mock.calls[1]);

    vi.stubEnv("RESEARCH_OPENAI_MODEL", "research-model");
    expect(getResearchModel()).toEqual({ modelId: "research-model" });
    expect(createProviderMock.mock.calls[0]).toEqual(createProviderMock.mock.calls[2]);
    expect(getModel()).toEqual({ modelId: "server-model" });
  });

  it("uses a separate research endpoint without sending it the chat key", () => {
    vi.stubEnv("RESEARCH_OPENAI_BASE_URL", "http://127.0.0.1:8080/v1/");
    getResearchModel();
    expect(createProviderMock).toHaveBeenLastCalledWith(expect.objectContaining({
      apiKey: "",
      baseURL: "http://127.0.0.1:8080/v1",
      fetch: undefined,
    }));

    vi.stubEnv("RESEARCH_OPENAI_API_KEY", "research-key");
    getResearchModel();
    expect(createProviderMock).toHaveBeenLastCalledWith(expect.objectContaining({ apiKey: "research-key" }));
    getModel();
    expect(createProviderMock).toHaveBeenLastCalledWith(expect.objectContaining({ apiKey: "server-key" }));
  });

  it("never sends the server key to a custom endpoint when the browser key is blank", () => {
    const config = sanitizeModelApiConfig({ baseUrl: "https://custom.example.com/v1", model: "custom-model" });
    getModel(config);
    expect(createProviderMock).toHaveBeenLastCalledWith(expect.objectContaining({
      apiKey: "",
      baseURL: "https://custom.example.com/v1",
    }));
  });

  it("allows a custom key or model with the server endpoint", () => {
    getModel(sanitizeModelApiConfig({ apiKey: "browser-key", model: "alternate-model" }));
    expect(createProviderMock).toHaveBeenLastCalledWith(expect.objectContaining({
      apiKey: "browser-key",
      baseURL: "https://server.example.com/v1",
      fetch: undefined,
    }));
    expect(providerMock).toHaveBeenLastCalledWith("alternate-model");
  });

  it("fails clearly when neither server nor browser credentials are available", () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    expect(() => getModel()).toThrow("OPENAI_API_KEY is not configured");
    expect(() => getModel(sanitizeModelApiConfig({ baseUrl: "https://custom.example.com/v1" }))).not.toThrow();
  });
});
