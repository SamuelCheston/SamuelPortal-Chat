import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  budgetReferenceChunks,
  CONTEXT_BUDGET,
  estimateTokens,
  getContextBudgetHealth,
  trimHistoryMessages,
  truncateAtBoundary,
  truncateToTokenBudget,
} from "@/lib/context-budget";
import type { ReferenceChunk } from "@/lib/types";

function chunk(id: string, content: string, documentId = "doc"): ReferenceChunk {
  return { id, documentId, title: id, locator: id, content, tokens: [] };
}

describe("context budget constants", () => {
  it("estimates Latin text at four characters per token and CJK at 1.5 tokens per character", () => {
    expect(estimateTokens("a".repeat(4_001))).toBe(1_001);
    expect(estimateTokens("中".repeat(1_500))).toBe(2_250);
    expect(estimateTokens("中a".repeat(4))).toBe(7);
    expect(CONTEXT_BUDGET.evidenceItemTokens).toBe(1_500);
    expect(CONTEXT_BUDGET.evidenceTotalTokens).toBe(6_000);
    expect(CONTEXT_BUDGET.historyTokens).toBe(1_200);
    expect(CONTEXT_BUDGET.remoteDocumentChars).toBe(6_000);
  });

  it("trims a Chinese chunk to 1500 tokens despite its character count", () => {
    const text = "中".repeat(5_000);
    const { text: cut, truncated } = truncateToTokenBudget(text, 1_500);
    expect(truncated).toBe(true);
    expect(estimateTokens(cut)).toBeLessThanOrEqual(1_500);
    expect(cut.length).toBeLessThan(1_100);
  });
});

describe("boundary truncation", () => {
  it("prefers paragraph breaks over sentence breaks", () => {
    const text = `${"a".repeat(1_000)}\n\n${"b".repeat(1_000)}\n\n${"c".repeat(1_000)}`;
    const { text: cut, truncated } = truncateAtBoundary(text, 2_500);
    expect(truncated).toBe(true);
    expect(cut.endsWith("b".repeat(1_000))).toBe(true);
    expect(cut.length).toBe(2_002);
  });

  it("falls back to a sentence boundary instead of cutting a sentence in half", () => {
    const text = `${"a".repeat(900)}. ${"b".repeat(900)}. ${"c".repeat(900)}`;
    const { text: cut } = truncateAtBoundary(text, 2_000);
    expect(cut.endsWith(".")).toBe(true);
    expect(cut.length).toBeLessThan(2_000);
    expect(text.startsWith(cut)).toBe(true);
  });

  it("never leaves a date fragment at the cut", () => {
    const text = `${"x".repeat(1_000)} 2026-10-06 服务拆分收尾${"y".repeat(200)}`;
    const { text: cut } = truncateAtBoundary(text, 1_010);
    expect(cut.endsWith("2026-10-06")).toBe(true);
    expect(cut).not.toMatch(/2026-10$/);
  });

  it("drops a date token when it cannot be completed", () => {
    const text = `${"x".repeat(1_000)} 2026-10- ${"y".repeat(200)}`;
    const { text: cut } = truncateAtBoundary(text, 1_009);
    expect(cut).toBe("x".repeat(1_000));
  });

  it("keeps the real split date whole for every cut inside it", () => {
    const text = "The Yggdrasil protocol and skin/texture features were **split out on 2026-10-06** into dedicated microservices: HRPAuth-Yggdrasil-API, HASkinLib, and HASkinProxy.";
    const start = text.indexOf("2026-10-06");
    for (let limit = start + 6; limit < start + 10; limit += 1) {
      const { text: cut } = truncateAtBoundary(text, limit);
      expect(cut.endsWith("2026-10-06")).toBe(true);
    }
  });

  it("does not treat a sentence-ending period as a numeric separator", () => {
    const { text: cut } = truncateAtBoundary("Hello world. This is more text here.", 13);
    expect(cut).toBe("Hello world.");
  });

  it("keeps short text untouched", () => {
    const text = "short evidence";
    expect(truncateAtBoundary(text, 6_000)).toEqual({ text, truncated: false });
  });
});

describe("evidence budgeting", () => {
  it("preserves relevance order and reports dropped evidence", () => {
    const chunks = Array.from({ length: 6 }, (_, index) => chunk(`c${index}`, `${index}`.repeat(6_000), `doc${index}`));
    const result = budgetReferenceChunks(chunks);
    expect(result.chunks.map(({ id }) => id)).toEqual(["c0", "c1", "c2", "c3"]);
    expect(result.stats).toEqual({
      originalCount: 6,
      keptCount: 4,
      droppedChars: 12_000,
      truncatedChunks: 0,
    });
    expect(getContextBudgetHealth().last).toMatchObject({ originalCount: 6, keptCount: 4, droppedChars: 12_000 });
  });

  it("records health only when evidence is actually dropped", () => {
    const before = getContextBudgetHealth().events;
    budgetReferenceChunks([chunk("small", "tiny")]);
    expect(getContextBudgetHealth().events).toBe(before);
  });

  it("keeps a document's sections together instead of dropping the middle", () => {
    const chunks = [
      chunk("m0", "M0", "roadmap"),
      chunk("other", "unrelated", "other"),
      chunk("m1", "M1", "roadmap"),
      chunk("m2", "M2", "roadmap"),
    ];
    const result = budgetReferenceChunks(chunks);
    expect(result.chunks.map(({ id }) => id)).toEqual(["m0", "m1", "m2", "other"]);
  });
});

describe("history trimming", () => {
  const message = (text: string) => ({ role: "user", parts: [{ type: "text", text }] });

  it("keeps the newest turns inside the budget", () => {
    const messages = [message("a".repeat(10_000)), message("old"), message("new")];
    const trimmed = trimHistoryMessages(messages);
    expect(trimmed.at(-1)?.parts[0].text).toBe("new");
    expect(trimmed.at(-2)?.parts[0].text).toBe("old");
    expect(trimmed.every(({ parts }) => (parts[0].text || "").length <= 4_800)).toBe(true);
  });

  it("truncates a single oversized turn at a boundary", () => {
    const text = `${"a".repeat(3_000)}\n\n${"b".repeat(3_000)}`;
    const trimmed = trimHistoryMessages([message(text)]);
    expect(trimmed).toHaveLength(1);
    expect(trimmed[0]?.parts[0].text).toBe("a".repeat(3_000));
  });

  it("returns an empty history unchanged", () => {
    expect(trimHistoryMessages([])).toEqual([]);
  });
});
