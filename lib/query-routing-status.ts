export type QueryRoutingSource = "mapped" | "model" | "fallback";

export type QueryRoutingHealth = {
  total: number;
  mapped: number;
  model: number;
  fallback: number;
  lastAt: string | null;
  lastSource: QueryRoutingSource | null;
  lastMatched: string[];
  modelTranslationEnabled: boolean;
};

type QueryRoutingState = Omit<QueryRoutingHealth, "modelTranslationEnabled">;

const state: QueryRoutingState = {
  total: 0,
  mapped: 0,
  model: 0,
  fallback: 0,
  lastAt: null,
  lastSource: null,
  lastMatched: [],
};

export function isQueryModelTranslationEnabled(): boolean {
  return process.env.QUERY_MODEL_TRANSLATION === "true";
}

// Only the route and rule ids are recorded. Raw visitor questions stay out of
// logs and health output.
export function recordQueryRouting(result: { source: QueryRoutingSource; matched?: string[] }): void {
  state.total += 1;
  state[result.source] += 1;
  state.lastAt = new Date().toISOString();
  state.lastSource = result.source;
  state.lastMatched = result.matched || [];
  console.info(`[query-routing] ${JSON.stringify({
    event: "resolved",
    source: result.source,
    matched: state.lastMatched,
    total: state.total,
  })}`);
}

export function resetQueryRoutingStatus(): void {
  state.total = 0;
  state.mapped = 0;
  state.model = 0;
  state.fallback = 0;
  state.lastAt = null;
  state.lastSource = null;
  state.lastMatched = [];
}

export function getQueryRoutingHealth(): QueryRoutingHealth {
  return { ...state, modelTranslationEnabled: isQueryModelTranslationEnabled() };
}
