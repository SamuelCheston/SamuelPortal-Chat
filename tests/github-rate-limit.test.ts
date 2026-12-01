import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { githubClient } from "@/lib/remote-references";

// Regression test for the GitHub quota-exhaustion path. Before the fix Octokit's
// default throttling handler returned true and waited for the reset (tens of
// seconds) before failing. The client now opts out so a 403 fails immediately.
describe("GitHub quota exhaustion regression", () => {
  it("fails fast on a 403 rate-limit response instead of waiting for the reset", async () => {
    const resetAt = Math.floor(Date.now() / 1000) + 1;
    const fetcher = vi.fn<typeof fetch>(async () => new Response("rate limited", {
      status: 403,
      headers: {
        "x-ratelimit-remaining": "0",
        "x-ratelimit-reset": String(resetAt),
        "retry-after": "1",
      },
    }));

    const started = Date.now();
    await expect(
      githubClient(new AbortController().signal, fetcher).request("GET /search/repositories", { q: "portal" }),
    ).rejects.toMatchObject({ status: 403 });
    const elapsed = Date.now() - started;

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(elapsed).toBeLessThan(500);
  });
});
