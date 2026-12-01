import { describe, expect, it } from "vitest";
import { describeReferenceSyncState } from "@/lib/reference-sync-status";

describe("reference sync health", () => {
  it("reports an unauthenticated GitHub quota explicitly", () => {
    const health = describeReferenceSyncState(null, false);
    expect(health.github.tokenConfigured).toBe(false);
    expect(health.github.limitPerHour).toBe(60);
    expect(health.github.mayBeIncomplete).toBe(true);
    expect(health.warnings.join(" ")).toContain("未认证");
    expect(health.status).toBe("not-run");
  });

  it("surfaces last run times and pending translations", () => {
    const health = describeReferenceSyncState({
      lastRunAt: "2026-11-30T01:00:00.000Z",
      lastSuccessAt: "2026-11-30T01:00:00.000Z",
      lastFullSuccessAt: null,
      github: { authenticated: true, limitPerHour: 5000, mayBeIncomplete: false },
      translationQueue: [{}, {}],
      warnings: [],
    }, true);
    expect(health.status).toBe("ran");
    expect(health.lastSuccessAt).toBe("2026-11-30T01:00:00.000Z");
    expect(health.translationPending).toBe(2);
    expect(health.github.limitPerHour).toBe(5000);
    expect(health.github.lastRunAuthenticated).toBe(true);
  });

  it("reports an interrupted sync even when an older successful state exists", () => {
    const health = describeReferenceSyncState({
      lastRunAt: "2026-11-30T01:00:00.000Z",
      lastSuccessAt: "2026-11-30T01:00:00.000Z",
      lastFullSuccessAt: "2026-11-30T01:00:00.000Z",
      github: { authenticated: true, limitPerHour: 5000, mayBeIncomplete: false },
      translationQueue: [],
      warnings: [],
    }, true, "2026-12-01T05:00:00.000Z");
    expect(health.status).toBe("interrupted");
    expect(health.runningSince).toBe("2026-12-01T05:00:00.000Z");
    expect(health.github.mayBeIncomplete).toBe(true);
    expect(health.warnings.join(" ")).toContain("未完成");
  });
});
