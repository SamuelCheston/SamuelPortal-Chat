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

import { getModel } from "@/lib/model";

describe("request-scoped model provider", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("OPENAI_API_KEY", "server-key");
    vi.stubEnv("OPENAI_BASE_URL", "https://server.example.com/v1");
    vi.stubEnv("OPENAI_MODEL", "server-model");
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
