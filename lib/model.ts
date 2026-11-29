import "server-only";

import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { createGuardedModelFetch } from "@/lib/model-target";
import type { ModelApiConfig } from "@/lib/types";

export function getModel(config?: ModelApiConfig) {
  const apiKey = config?.apiKey || (config?.baseUrl ? "" : process.env.OPENAI_API_KEY?.trim() || "");
  if (!apiKey && !config?.baseUrl) throw new Error("OPENAI_API_KEY is not configured");

  const baseURL = config?.baseUrl || process.env.OPENAI_BASE_URL?.trim() || "https://api.openai.com/v1";
  const provider = createOpenAICompatible({
    name: "openai-compatible",
    apiKey,
    baseURL,
    fetch: config?.baseUrl ? createGuardedModelFetch() : undefined,
    includeUsage: true,
  });
  return provider(config?.model || process.env.OPENAI_MODEL?.trim() || "gpt-4o-mini");
}

export function isMockModelEnabled(): boolean {
  return process.env.MOCK_MODEL === "true";
}
