import { describe, expect, it } from "vitest";
import {
  InvalidModelConfigError,
  emptyModelApiConfig,
  generationParameters,
  hasCustomModelConfig,
  isPrivateAddress,
  sanitizeModelApiConfig,
} from "@/lib/model-config";
import {
  MODEL_API_STORAGE_KEY,
  clearBrowserModelApiConfig,
  loadBrowserModelApiConfig,
  saveBrowserModelApiConfig,
} from "@/lib/model-config-storage";

class MemoryStorage implements Storage {
  private values = new Map<string, string>();
  get length() { return this.values.size; }
  clear() { this.values.clear(); }
  getItem(key: string) { return this.values.get(key) ?? null; }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  removeItem(key: string) { this.values.delete(key); }
  setItem(key: string, value: string) { this.values.set(key, value); }
}

describe("model API configuration", () => {
  it("uses server defaults when configuration is empty", () => {
    expect(sanitizeModelApiConfig(undefined)).toBeUndefined();
    expect(sanitizeModelApiConfig(emptyModelApiConfig())).toBeUndefined();
    expect(hasCustomModelConfig(emptyModelApiConfig())).toBe(false);
    expect(generationParameters()).toEqual({
      temperature: 0.2,
      maxOutputTokens: 1_200,
    });
  });

  it("normalizes custom values and applies per-field defaults", () => {
    expect(sanitizeModelApiConfig({
      baseUrl: " https://api.example.com/v1/ ",
      apiKey: " test-key ",
      model: " test-model ",
      temperature: 0.7,
      maxOutputTokens: 1200,
    })).toEqual({
      baseUrl: "https://api.example.com/v1",
      apiKey: "test-key",
      model: "test-model",
      temperature: 0.7,
      maxOutputTokens: 1200,
    });
    expect(sanitizeModelApiConfig({ model: "custom-model" })).toEqual({
      baseUrl: "", apiKey: "", model: "custom-model", temperature: null, maxOutputTokens: null,
    });
    expect(generationParameters({ ...emptyModelApiConfig(), model: "custom", temperature: 0, maxOutputTokens: 1 })).toEqual({
      temperature: 0,
      maxOutputTokens: 1,
    });
  });

  it.each([
    "http://api.example.com/v1",
    "https://user:password@api.example.com/v1",
    "https://api.example.com/v1?key=secret",
    "https://api.example.com/v1#fragment",
    "https://localhost/v1",
    "https://service.local/v1",
    "https://127.0.0.1/v1",
    "https://10.0.0.1/v1",
    "https://169.254.169.254/v1",
    "https://[::1]/v1",
    "https://[fd00::1]/v1",
  ])("rejects unsafe or malformed target %s", (baseUrl) => {
    expect(() => sanitizeModelApiConfig({ baseUrl })).toThrow(InvalidModelConfigError);
  });

  it.each([
    { temperature: -0.1 },
    { temperature: 2.1 },
    { temperature: Number.NaN },
    { temperature: "0.2" },
    { maxOutputTokens: 0 },
    { maxOutputTokens: 32_001 },
    { maxOutputTokens: 1.5 },
    { maxOutputTokens: "100" },
    { apiKey: "x".repeat(4_097) },
    { model: "x".repeat(201) },
  ])("rejects invalid parameters %j", (value) => {
    expect(() => sanitizeModelApiConfig(value)).toThrow(InvalidModelConfigError);
  });

  it("recognizes private and special-purpose addresses", () => {
    for (const address of ["0.0.0.0", "100.64.0.1", "192.168.1.1", "198.18.0.1", "224.0.0.1", "::", "::1", "::127.0.0.1", "::ffff:127.0.0.1", "64:ff9b::7f00:1", "fc00::1", "fe80::1", "ff02::1"]) {
      expect(isPrivateAddress(address), address).toBe(true);
    }
    for (const address of ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"]) {
      expect(isPrivateAddress(address), address).toBe(false);
    }
  });
});

describe("browser model API storage", () => {
  it("round-trips settings separately from chat history", () => {
    const storage = new MemoryStorage();
    const config = sanitizeModelApiConfig({ baseUrl: "https://api.example.com/v1", apiKey: "browser-key", temperature: 0.4 });
    expect(saveBrowserModelApiConfig(storage, config!)).toBe(true);
    storage.setItem("samuel-portal-chat-v1", "chat-history");

    expect(loadBrowserModelApiConfig(storage)).toEqual(config);
    clearBrowserModelApiConfig(storage);
    expect(loadBrowserModelApiConfig(storage)).toEqual(emptyModelApiConfig());
    expect(storage.getItem("samuel-portal-chat-v1")).toBe("chat-history");
  });

  it("ignores malformed, unsupported, and invalid stored settings", () => {
    const storage = new MemoryStorage();
    for (const raw of [
      "not-json",
      JSON.stringify({ version: 2, config: { model: "old" } }),
      JSON.stringify({ version: 1, config: { baseUrl: "http://localhost/v1" } }),
    ]) {
      storage.setItem(MODEL_API_STORAGE_KEY, raw);
      expect(loadBrowserModelApiConfig(storage)).toEqual(emptyModelApiConfig());
    }
  });

  it("removes saved settings when reset to defaults", () => {
    const storage = new MemoryStorage();
    saveBrowserModelApiConfig(storage, sanitizeModelApiConfig({ apiKey: "browser-key" })!);
    saveBrowserModelApiConfig(storage, emptyModelApiConfig());
    expect(storage.getItem(MODEL_API_STORAGE_KEY)).toBeNull();
  });

  it("returns false instead of throwing when storage is unavailable", () => {
    const storage = new MemoryStorage();
    storage.setItem = () => { throw new Error("quota"); };
    expect(saveBrowserModelApiConfig(storage, sanitizeModelApiConfig({ model: "custom" })!)).toBe(false);
    expect(() => clearBrowserModelApiConfig(storage)).not.toThrow();
  });
});
