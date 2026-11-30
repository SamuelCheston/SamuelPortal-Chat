import { readFile } from "node:fs/promises";
import path from "node:path";

const STATE_PATH = path.join(process.cwd(), "content", "references", "generated", ".sync-state.json");
const UNAUTHENTICATED_WARNING = "GitHub 未认证：API 配额 60 次/小时，可能不完整";

type SyncState = {
  lastRunAt?: string | null;
  lastSuccessAt?: string | null;
  lastFullSuccessAt?: string | null;
  github?: { authenticated?: boolean; limitPerHour?: number; mayBeIncomplete?: boolean };
  warnings?: string[];
  translationQueue?: unknown[];
};

export type ReferenceSyncHealth = {
  status: "ran" | "not-run";
  lastRunAt: string | null;
  lastSuccessAt: string | null;
  lastFullSuccessAt: string | null;
  translationPending: number;
  github: {
    tokenConfigured: boolean;
    limitPerHour: number;
    mayBeIncomplete: boolean;
    lastRunAuthenticated: boolean | null;
  };
  warnings: string[];
};

export function describeReferenceSyncState(state: SyncState | null, tokenConfigured: boolean): ReferenceSyncHealth {
  const warnings = [...(tokenConfigured ? [] : [UNAUTHENTICATED_WARNING]), ...(state?.warnings || [])];
  return {
    status: state ? "ran" : "not-run",
    lastRunAt: state?.lastRunAt || null,
    lastSuccessAt: state?.lastSuccessAt || null,
    lastFullSuccessAt: state?.lastFullSuccessAt || null,
    translationPending: Array.isArray(state?.translationQueue) ? state.translationQueue.length : 0,
    github: {
      tokenConfigured,
      limitPerHour: tokenConfigured ? 5000 : 60,
      mayBeIncomplete: !tokenConfigured,
      lastRunAuthenticated: typeof state?.github?.authenticated === "boolean" ? state.github.authenticated : null,
    },
    warnings: [...new Set(warnings)],
  };
}

export async function getReferenceSyncHealth(): Promise<ReferenceSyncHealth> {
  const tokenConfigured = Boolean(process.env.GITHUB_TOKEN?.trim());
  try {
    const state = JSON.parse(await readFile(STATE_PATH, "utf8")) as SyncState;
    return describeReferenceSyncState(state, tokenConfigured);
  } catch {
    return describeReferenceSyncState(null, tokenConfigured);
  }
}
