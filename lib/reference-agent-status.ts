import "server-only";

export type ReferenceAgentRelevance = "none" | "weak" | "strong";
export type ReferenceAgentSource = "model" | "rules" | "cache" | "shared";
export type ReferenceAgentFallback =
  | "disabled" | "unconfigured" | "mock" | "no-candidates" | "single-candidate"
  | "no-selection" | "invalid-cache" | "timeout" | "model-error";

export type ReferenceAgentUsage = {
  candidates: number;
  candidateChars: number;
  selectedChunks: number;
  selectedChars: number;
  localRelevance: ReferenceAgentRelevance;
  forcedRetrieval: boolean;
  modelInvoked: boolean;
  source: ReferenceAgentSource;
  fallbackReason: ReferenceAgentFallback | null;
  toolChainCompleted: boolean | null;
  elapsedMs: number;
  truncated: boolean;
};

export type ReferenceAgentHealth = {
  invocations: number;
  lastRunAt: string | null;
  last: ReferenceAgentUsage | null;
  totalSelectedChunks: number;
  totalSelectedChars: number;
  maxSelectedChunks: number;
  maxSelectedChars: number;
  bySource: Record<ReferenceAgentSource, number>;
  fallbacks: number;
  completedToolChains: number;
};

const state: ReferenceAgentHealth = {
  invocations: 0,
  lastRunAt: null,
  last: null,
  totalSelectedChunks: 0,
  totalSelectedChars: 0,
  maxSelectedChunks: 0,
  maxSelectedChars: 0,
  bySource: { model: 0, rules: 0, cache: 0, shared: 0 },
  fallbacks: 0,
  completedToolChains: 0,
};

export function recordReferenceAgentUsage(usage: ReferenceAgentUsage): void {
  state.invocations += 1;
  state.lastRunAt = new Date().toISOString();
  state.last = usage;
  state.totalSelectedChunks += usage.selectedChunks;
  state.totalSelectedChars += usage.selectedChars;
  state.maxSelectedChunks = Math.max(state.maxSelectedChunks, usage.selectedChunks);
  state.maxSelectedChars = Math.max(state.maxSelectedChars, usage.selectedChars);
  state.bySource[usage.source] += 1;
  if (usage.fallbackReason !== null) state.fallbacks += 1;
  if (usage.toolChainCompleted === true) state.completedToolChains += 1;
}

export function getReferenceAgentHealth(): ReferenceAgentHealth {
  return {
    ...state,
    bySource: { ...state.bySource },
    last: state.last ? { ...state.last } : null,
  };
}
