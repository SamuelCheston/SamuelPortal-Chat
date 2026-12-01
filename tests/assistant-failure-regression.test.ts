import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  getAssistantDisplayState,
  getFinishAnnouncementKey,
  safeErrorMessage,
} from "@/lib/assistant-failure";
import { createSendGate } from "@/lib/send-gate";

// Regression tests for the error paths found by fault injection. Each test
// pins the fixed decision logic and the component wiring that uses it, so
// reverting the fix turns the test red.
const componentSource = readFile(new URL("../components/chat-portal.tsx", import.meta.url), "utf8");

describe("model failure regression (500 / timeout)", () => {
  it("shows a fixed safe message instead of the raw provider error", async () => {
    const fallback = "Answer generation failed. Please try again.";
    const serverError = Object.assign(
      new Error("AI_APICallError: 500 Internal Server Error https://api.internal.example.com/v1 Authorization: Bearer sk-test-SECRET"),
      { statusCode: 500 },
    );
    const timeout = new DOMException("The operation was aborted due to timeout", "TimeoutError");

    for (const error of [serverError, timeout]) {
      const shown = safeErrorMessage(error, fallback);
      expect(shown).toBe(fallback);
      expect(shown).not.toContain("sk-test-SECRET");
      expect(shown).not.toContain("internal.example.com");
      expect(shown).not.toContain("500");
    }

    const source = await componentSource;
    expect(source).toContain('safeErrorMessage(error, t("Composer.generationFailed"))');
    expect(source).not.toContain('error.message || t("Composer.generationFailed")');
  });
});

describe("empty stream regression", () => {
  it("shows an empty answer, not a spinner, and announces it as empty", async () => {
    expect(getAssistantDisplayState({ text: "", isStreaming: false })).toBe("empty");
    expect(getAssistantDisplayState({ text: "   \n", isStreaming: false })).toBe("empty");
    expect(getAssistantDisplayState({ text: "", isStreaming: true })).toBe("streaming");
    expect(getAssistantDisplayState({ text: "partial", isStreaming: true })).toBe("content");

    expect(
      getFinishAnnouncementKey({ isEmpty: true, isAbort: false, isDisconnect: false, isError: false }),
    ).toBe("Announcement.emptyAnswer");
    expect(
      getFinishAnnouncementKey({ isEmpty: false, isAbort: false, isDisconnect: false, isError: false }),
    ).toBe("Announcement.completed");
    expect(
      getFinishAnnouncementKey({ isEmpty: true, isAbort: true, isDisconnect: false, isError: false }),
    ).toBeNull();

    const source = await componentSource;
    expect(source).toContain("getAssistantDisplayState({ text, isStreaming: isStreamingMessage })");
    expect(source).toContain(
      "getFinishAnnouncementKey({ isEmpty: emptyAnswer, isAbort, isDisconnect, isError })",
    );
  });
});

describe("duplicate submit regression", () => {
  it("lets only the first synchronous send through, then releases the gate", async () => {
    const gate = createSendGate();
    expect(gate.tryAcquire()).toBe(true);
    expect(gate.tryAcquire()).toBe(false);
    expect(gate.tryAcquire()).toBe(false);
    gate.release();
    expect(gate.tryAcquire()).toBe(true);

    // The component must take the synchronous lock before it awaits a send,
    // otherwise two submits in the same tick both read a stale "busy" state.
    const source = await componentSource;
    const start = source.indexOf("const sendQuestion = async");
    const end = source.indexOf("const submit =", start);
    const body = source.slice(start, end);
    const acquire = body.indexOf("sendGateRef.current.tryAcquire()");
    const send = body.indexOf("sendMessage(");
    expect(acquire).toBeGreaterThan(-1);
    expect(send).toBeGreaterThan(-1);
    expect(acquire).toBeLessThan(send);
  });
});
