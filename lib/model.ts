import "server-only";

import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { createGuardedModelFetch } from "@/lib/model-target";
import { getChatModelTarget, getResearchModelTarget } from "@/lib/server-model-targets.mjs";
import type { ModelApiConfig } from "@/lib/types";

function createModel(baseURL: string, apiKey: string, model: string, useGuardedFetch = false) {
  const provider = createOpenAICompatible({
    name: "openai-compatible",
    apiKey,
    baseURL,
    fetch: useGuardedFetch ? createGuardedModelFetch() : undefined,
    includeUsage: true,
  });
  return provider(model);
}

export function getModel(config?: ModelApiConfig) {
  const target = getChatModelTarget();
  const apiKey = config?.apiKey || (config?.baseUrl ? "" : target.apiKey);
  if (!apiKey && !config?.baseUrl) throw new Error("OPENAI_API_KEY is not configured");

  return createModel(config?.baseUrl || target.baseUrl, apiKey, config?.model || target.model, Boolean(config?.baseUrl));
}

export function getResearchModel(target = getResearchModelTarget()) {
  if (!target.configured) throw new Error("Research model is not configured");
  return createModel(target.baseUrl, target.apiKey, target.model);
}

export function isMockModelEnabled(): boolean {
  return process.env.MOCK_MODEL === "true";
}
