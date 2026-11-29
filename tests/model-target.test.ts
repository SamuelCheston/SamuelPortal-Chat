import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InvalidModelConfigError } from "@/lib/model-config";

const { lookupMock } = vi.hoisted(() => ({ lookupMock: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("node:dns/promises", () => ({ lookup: lookupMock }));

import { assertPublicModelTarget, createGuardedModelFetch } from "@/lib/model-target";

describe("custom model target validation", () => {
  beforeEach(() => {
    lookupMock.mockReset();
    lookupMock.mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("accepts a public HTTPS target after DNS validation", async () => {
    await expect(assertPublicModelTarget("https://api.example.com/v1")).resolves.toBeUndefined();
    expect(lookupMock).toHaveBeenCalledWith("api.example.com", { all: true, verbatim: true });
  });

  it("rejects targets resolving to any private address", async () => {
    lookupMock.mockResolvedValue([
      { address: "93.184.216.34", family: 4 },
      { address: "127.0.0.1", family: 4 },
    ]);
    await expect(assertPublicModelTarget("https://api.example.com/v1")).rejects.toBeInstanceOf(InvalidModelConfigError);
  });

  it("rejects DNS failures and empty answers", async () => {
    lookupMock.mockRejectedValueOnce(new Error("ENOTFOUND"));
    await expect(assertPublicModelTarget("https://api.example.com/v1")).rejects.toBeInstanceOf(InvalidModelConfigError);
    lookupMock.mockResolvedValueOnce([]);
    await expect(assertPublicModelTarget("https://api.example.com/v1")).rejects.toBeInstanceOf(InvalidModelConfigError);
  });

  it("rejects redirects and revalidates every outbound request", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("ok"));
    vi.stubGlobal("fetch", fetchMock);
    const guardedFetch = createGuardedModelFetch();

    await guardedFetch("https://api.example.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: "Bearer browser-key" },
    });

    expect(fetchMock).toHaveBeenCalledWith("https://api.example.com/v1/chat/completions", expect.objectContaining({ redirect: "error" }));
    expect(lookupMock).toHaveBeenCalledTimes(1);

    lookupMock.mockResolvedValue([{ address: "10.0.0.5", family: 4 }]);
    await expect(guardedFetch("https://api.example.com/v1/chat/completions")).rejects.toBeInstanceOf(InvalidModelConfigError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
