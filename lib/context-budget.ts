import "server-only";

import type { ReferenceChunk } from "@/lib/types";

// Every context assembly path (local retrieval, proactive retrieval, remote
// research, history) funnels through this module so the token budget stays
// consistent. Tokens are estimated from characters only: a CJK character costs
// 1.5 tokens and any other character a quarter token. The factors are
// calibrated against cl100k on this corpus (Chinese references tokenize above
// one token per character, English prose around four characters per token) so
// the hard ceiling holds for both languages without pulling a tokenizer into
// the request path.
export const CONTEXT_BUDGET = {
  evidenceItemTokens: 1_500,
  evidenceTotalTokens: 6_000,
  historyTokens: 1_200,
  remoteDocumentChars: 6_000,
} as const;

const CJK_TOKENS_PER_CHAR = 1.5;

const CJK = /[\u2e80-\u2eff\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef\uac00-\ud7af]/g;

export function estimateTokens(text: string): number {
  const cjk = text.match(CJK)?.length || 0;
  return Math.ceil(cjk * CJK_TOKENS_PER_CHAR + (text.length - cjk) / 4);
}

export type EvidenceBudgetStats = {
  originalCount: number;
  keptCount: number;
  droppedChars: number;
  truncatedChunks: number;
};

export type EvidenceBudgetHealth = {
  events: number;
  lastAt: string | null;
  last: EvidenceBudgetStats | null;
  totalDroppedChars: number;
  maxDroppedChars: number;
};

const health: EvidenceBudgetHealth = {
  events: 0,
  lastAt: null,
  last: null,
  totalDroppedChars: 0,
  maxDroppedChars: 0,
};

export function getContextBudgetHealth(): EvidenceBudgetHealth {
  return { ...health, last: health.last ? { ...health.last } : null };
}

function recordEvidenceBudget(stats: EvidenceBudgetStats): void {
  if (stats.droppedChars <= 0) return;
  health.events += 1;
  health.lastAt = new Date().toISOString();
  health.last = { ...stats };
  health.totalDroppedChars += stats.droppedChars;
  health.maxDroppedChars = Math.max(health.maxDroppedChars, stats.droppedChars);
  console.info("[context-budget]", JSON.stringify({ event: "evidence_truncated", ...stats }));
}

const PARAGRAPH_BREAK = "\n\n";
// A sentence ends at Chinese punctuation, or at Latin punctuation followed by
// whitespace. The whitespace guard keeps "v1.2" and URLs from splitting.
const CJK_SENTENCE_END = "。！？；";

// Dates, versions, numbers and URLs are atomic: a cut that lands inside one
// would leave a fragment such as "2026-10" that reads like a complete value and
// invites the model to invent the rest. These characters form the runs that
// must not be split.
const TOKEN_CHAR = /[0-9A-Za-z]/;
const TOKEN_SEPARATOR = /[._:/@%+-]/;
const MAX_TOKEN_OVERSHOOT = 32;

function isTokenChar(char: string | undefined): boolean {
  return char !== undefined && (TOKEN_CHAR.test(char) || TOKEN_SEPARATOR.test(char));
}

// Move a cut that lands inside an atomic token to the token edge: finish the
// token when only a few characters are missing, otherwise drop the partial
// token entirely. A cut that lands right after a separator inside a token is
// also treated as incomplete.
function protectTokenBoundary(text: string, cut: number): number {
  if (cut <= 0 || cut >= text.length) return cut;

  let start = cut;
  while (start > 0 && isTokenChar(text[start - 1])) start -= 1;
  let end = cut;
  while (end < text.length && isTokenChar(text[end])) end += 1;

  const run = text.slice(start, end);
  // Only numeric tokens (dates, times, versions, numbers, IDs, URLs with
  // digits) are protected. Plain words may still be hard-cut as before, so a
  // long unbroken string does not collapse to an empty chunk.
  if (!/[0-9]/.test(run)) return cut;

  if (cut > start && cut < end) {
    return end - cut <= MAX_TOKEN_OVERSHOOT ? end : start;
  }
  if (cut === end && TOKEN_SEPARATOR.test(text[cut - 1] || "")) {
    // "...2026-10-" would otherwise read as a complete date prefix.
    return start;
  }
  return cut;
}

function boundaryBefore(text: string, limit: number): number {
  const floor = Math.floor(limit * 0.55);

  const paragraph = text.lastIndexOf(PARAGRAPH_BREAK, limit);
  if (paragraph >= floor) return protectTokenBoundary(text, paragraph + PARAGRAPH_BREAK.length);

  const line = text.lastIndexOf("\n", limit);
  if (line >= floor) return protectTokenBoundary(text, line + 1);

  for (let index = limit; index >= floor; index -= 1) {
    const char = text[index];
    if (CJK_SENTENCE_END.includes(char)) return protectTokenBoundary(text, index + 1);
    if (".!?;".includes(char) && (index + 1 >= text.length || /\s/.test(text[index + 1]))) {
      return protectTokenBoundary(text, index + 1);
    }
  }

  // No boundary in the tail of the allowed range: hard cut rather than
  // dropping the whole piece. The cut still may not split a date or number.
  return protectTokenBoundary(text, limit);
}

export function truncateAtBoundary(text: string, maxChars: number): { text: string; truncated: boolean } {
  if (maxChars <= 0) return { text: "", truncated: text.length > 0 };
  if (text.length <= maxChars) return { text, truncated: false };
  return { text: text.slice(0, boundaryBefore(text, maxChars)).trimEnd(), truncated: true };
}

// Character index whose prefix still fits the token budget. The estimate is
// monotonic in prefix length, so a binary search is enough and stays exact for
// mixed Chinese/English text without a tokenizer.
function charsWithinTokens(text: string, tokens: number): number {
  if (tokens <= 0) return 0;
  if (estimateTokens(text) <= tokens) return text.length;
  let low = 0;
  let high = text.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (estimateTokens(text.slice(0, middle)) <= tokens) low = middle;
    else high = middle - 1;
  }
  return low;
}

export function truncateToTokenBudget(text: string, tokens: number): { text: string; truncated: boolean } {
  const limit = charsWithinTokens(text, tokens);
  return truncateAtBoundary(text, limit);
}

// Relevance ranking can scatter one document's sections across the list, so a
// plain prefix cut may keep a document's opening and closing sections while
// dropping the middle (for example a roadmap's M0 and M7 but not M1–M6). Group
// each document's chunks in their incoming order and cap the document's
// characters, so a truncated document stays section-coherent.
function groupDocumentSections(chunks: ReferenceChunk[]): ReferenceChunk[] {
  const byDocument = new Map<string, ReferenceChunk[]>();
  for (const chunk of chunks) {
    const siblings = byDocument.get(chunk.documentId);
    if (siblings) siblings.push(chunk);
    else byDocument.set(chunk.documentId, [chunk]);
  }

  const ordered: ReferenceChunk[] = [];
  const emitted = new Set<string>();
  for (const chunk of chunks) {
    if (emitted.has(chunk.documentId)) continue;
    emitted.add(chunk.documentId);
    let chars = 0;
    for (const sibling of byDocument.get(chunk.documentId) || []) {
      if (chars + sibling.content.length > CONTEXT_BUDGET.remoteDocumentChars) continue;
      ordered.push(sibling);
      chars += sibling.content.length;
    }
  }
  return ordered;
}

// Chunks arrive already ranked by relevance. Truncation walks that order and
// keeps it: each chunk is capped individually, then the running total stops
// the context from growing past the evidence budget.
export function budgetReferenceChunks(
  chunks: ReferenceChunk[],
  options: { itemTokens?: number; totalTokens?: number } = {},
): { chunks: ReferenceChunk[]; stats: EvidenceBudgetStats } {
  const itemTokens = options.itemTokens ?? CONTEXT_BUDGET.evidenceItemTokens;
  const totalTokens = options.totalTokens ?? CONTEXT_BUDGET.evidenceTotalTokens;

  const kept: ReferenceChunk[] = [];
  const originalChars = chunks.reduce((total, chunk) => total + chunk.content.trim().length, 0);
  let keptChars = 0;
  let remaining = totalTokens;
  let truncatedChunks = 0;

  for (const chunk of groupDocumentSections(chunks)) {
    const content = chunk.content.trim();
    if (!content) continue;
    if (remaining <= 0) continue;

    const limited = truncateToTokenBudget(content, Math.min(itemTokens, remaining));
    if (!limited.text) continue;
    if (limited.truncated) truncatedChunks += 1;
    kept.push(limited.text === content ? chunk : { ...chunk, content: limited.text });
    keptChars += limited.text.length;
    remaining -= estimateTokens(limited.text);
  }

  const stats: EvidenceBudgetStats = {
    originalCount: chunks.length,
    keptCount: kept.length,
    droppedChars: Math.max(0, originalChars - keptChars),
    truncatedChunks,
  };
  recordEvidenceBudget(stats);
  return { chunks: kept, stats };
}

type HistoryMessage = { parts: Array<{ type: string; text?: string }> };

function messageText(message: HistoryMessage): string {
  return message.parts
    .filter((part): part is { type: "text"; text: string } => part.type === "text" && typeof part.text === "string")
    .map((part) => part.text)
    .join("\n");
}

function withMessageText<T extends HistoryMessage>(message: T, text: string): T {
  return {
    ...message,
    parts: message.parts.map((part) => part.type === "text" ? { ...part, text } : part),
  };
}

// Keep the newest history turns that fit the budget. A single oversized turn is
// trimmed at a paragraph/sentence boundary instead of being dropped outright.
export function trimHistoryMessages<T extends HistoryMessage>(
  messages: T[],
  tokens: number = CONTEXT_BUDGET.historyTokens,
): T[] {
  const kept: T[] = [];
  let used = 0;

  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    const text = messageText(message);
    const size = estimateTokens(text) + 1;
    const remaining = tokens - used;
    if (remaining <= 0) break;
    if (size <= remaining) {
      kept.push(message);
      used += size;
      continue;
    }
    const limited = truncateToTokenBudget(text, Math.max(remaining - 1, 0));
    if (limited.text) {
      kept.push(withMessageText(message, limited.text));
      used += estimateTokens(limited.text) + 1;
    }
    break;
  }

  return kept.reverse();
}
