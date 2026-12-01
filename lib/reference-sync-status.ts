import { readFile } from "node:fs/promises";
import path from "node:path";

const STATE_PATH = path.join(process.cwd(), "content", "references", "generated", ".sync-state.json");
const RUNNING_PATH = path.join(process.cwd(), "content", "references", "generated", ".sync-running.json");
const UNAUTHENTICATED_WARNING = "GitHub 未认证：API 配额 60 次/小时，可能不完整";
const INTERRUPTED_WARNING = "上次资料同步未完成，当前语料可能不完整；请重新运行同步。";

type SyncState = {
  lastRunAt?: string | null;
  lastSuccessAt?: string | null;
  lastFullSuccessAt?: string | null;
  github?: { authenticated?: boolean; limitPerHour?: number; mayBeIncomplete?: boolean };
  warnings?: string[];
  translationQueue?: unknown[];
};

export type ReferenceSyncHealth = {
  status: "ran" | "not-run" | "interrupted";
  runningSince: string | null;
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

export function describeReferenceSyncState(
  state: SyncState | null,
  tokenConfigured: boolean,
  runningSince: string | null = null,
): ReferenceSyncHealth {
  const warnings = [...(tokenConfigured ? [] : [UNAUTHENTICATED_WARNING]), ...(state?.warnings || [])];
  if (runningSince) warnings.push(INTERRUPTED_WARNING);
  return {
    status: runningSince ? "interrupted" : state ? "ran" : "not-run",
    runningSince,
    lastRunAt: state?.lastRunAt || null,
    lastSuccessAt: state?.lastSuccessAt || null,
    lastFullSuccessAt: state?.lastFullSuccessAt || null,
    translationPending: Array.isArray(state?.translationQueue) ? state.translationQueue.length : 0,
    github: {
      tokenConfigured,
      limitPerHour: tokenConfigured ? 5000 : 60,
      mayBeIncomplete: !tokenConfigured || Boolean(runningSince),
      lastRunAuthenticated: typeof state?.github?.authenticated === "boolean" ? state.github.authenticated : null,
    },
    warnings: [...new Set(warnings)],
  };
}

export async function getReferenceSyncHealth(): Promise<ReferenceSyncHealth> {
  const tokenConfigured = Boolean(process.env.GITHUB_TOKEN?.trim());
  let runningSince: string | null = null;
  try {
    const running = JSON.parse(await readFile(RUNNING_PATH, "utf8")) as { startedAt?: unknown };
    runningSince = typeof running.startedAt === "string" ? running.startedAt : "unknown";
  } catch {
    runningSince = null;
  }
  try {
    const state = JSON.parse(await readFile(STATE_PATH, "utf8")) as SyncState;
    return describeReferenceSyncState(state, tokenConfigured, runningSince);
  } catch {
    return describeReferenceSyncState(null, tokenConfigured, runningSince);
  }
}
