import "server-only";

export type RemoteReferenceOutcome = "never" | "ok" | "empty" | "filtered" | "exhausted" | "degraded" | "failed";

export type RemoteReferenceHealth = {
  outcome: RemoteReferenceOutcome;
  lastAttemptAt: string | null;
  chunks: number;
  failures: number;
  consecutiveFailures: number;
  lastError: string | null;
  searches: number;
  contentChars: number;
  githubTokenConfigured: boolean;
};

type RemoteReferenceState = Omit<RemoteReferenceHealth, "githubTokenConfigured">;

const state: RemoteReferenceState = {
  outcome: "never",
  lastAttemptAt: null,
  chunks: 0,
  failures: 0,
  consecutiveFailures: 0,
  lastError: null,
  searches: 0,
  contentChars: 0,
};

export function remoteReferenceErrorMessage(error: unknown): string {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return message.slice(0, 300);
}

export function logRemoteReferenceEvent(
  event: string,
  fields: Record<string, unknown> = {},
  level: "info" | "warn" = "warn",
): void {
  const line = `[remote-references] ${JSON.stringify({ event, ...fields })}`;
  if (level === "info") console.info(line);
  else console.warn(line);
}

export function recordRemoteReferenceAttempt(result: {
  chunks: number;
  failures: number;
  lastError?: unknown;
  filtered?: number;
  searches?: number;
  contentChars?: number;
}): void {
  state.lastAttemptAt = new Date().toISOString();
  state.chunks = result.chunks;
  state.failures = result.failures;
  state.lastError = result.failures > 0 ? remoteReferenceErrorMessage(result.lastError) : null;
  state.searches = result.searches ?? 0;
  state.contentChars = result.contentChars ?? 0;

  if (result.chunks > 0) {
    state.outcome = result.failures > 0 ? "degraded" : "ok";
    state.consecutiveFailures = 0;
  } else if (result.failures > 0) {
    state.outcome = "failed";
    state.consecutiveFailures += 1;
  } else if ((result.filtered ?? 0) > 0) {
    state.outcome = "filtered";
    state.consecutiveFailures = 0;
  } else if ((result.searches ?? 0) > 0) {
    state.outcome = "exhausted";
    state.consecutiveFailures = 0;
  } else {
    state.outcome = "empty";
    state.consecutiveFailures = 0;
  }
}

export function getRemoteReferenceHealth(): RemoteReferenceHealth {
  return {
    ...state,
    githubTokenConfigured: Boolean(process.env.GITHUB_TOKEN?.trim()),
  };
}
