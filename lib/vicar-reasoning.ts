import { getChatModelTarget } from "@/lib/server-model-targets.mjs";
import type { ModelApiConfig } from "@/lib/types";

export type VicarReasoningEffort = "low" | "high";

export function vicarReasoningOptions(effort?: VicarReasoningEffort, config?: ModelApiConfig) {
  if (!effort) return undefined;

  const target = getChatModelTarget();
  const model = config?.model || target.model;
  if (!/^https:\/\/api\.siliconflow\.(?:cn|com)(?:\/|$)/i.test(config?.baseUrl || target.baseUrl) ||
      !/^(?:Pro\/)?Qwen\/Qwen3\.5-/i.test(model)) {
    return undefined;
  }

  return { openaiCompatible: { enable_thinking: effort === "high" } };
}
