import "server-only";

export type ReferenceAgentRelevance = "none" | "weak" | "strong";

export type ReferenceAgentUsage = {
  candidates: number;
  candidateChars: number;
  selectedChunks: number;
  selectedChars: number;
  localRelevance: ReferenceAgentRelevance;
  forcedRetrieval: boolean;
  modelInvoked: boolean;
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
};

const state: ReferenceAgentHealth = {
  invocations: 0,
  lastRunAt: null,
  last: null,
  totalSelectedChunks: 0,
  totalSelectedChars: 0,
  maxSelectedChunks: 0,
  maxSelectedChars: 0,
};

export function recordReferenceAgentUsage(usage: ReferenceAgentUsage): void {
  state.invocations += 1;
  state.lastRunAt = new Date().toISOString();
  state.last = usage;
  state.totalSelectedChunks += usage.selectedChunks;
  state.totalSelectedChars += usage.selectedChars;
  state.maxSelectedChunks = Math.max(state.maxSelectedChunks, usage.selectedChunks);
  state.maxSelectedChars = Math.max(state.maxSelectedChars, usage.selectedChars);
}

export function getReferenceAgentHealth(): ReferenceAgentHealth {
  return {
    ...state,
    last: state.last ? { ...state.last } : null,
  };
}
