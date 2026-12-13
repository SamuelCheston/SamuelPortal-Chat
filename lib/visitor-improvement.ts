import { useSyncExternalStore } from "react";
import type { ChatUIMessage } from "@/lib/types";

export const IMPROVEMENT_VERSION = 1;
export const IMPROVEMENT_SETTINGS_KEY = "samuel-portal-visitor-improvement";
const RATING_PREFIX = "samuel-portal-rating:";
const SAMPLE_PREFIX = "samuel-portal-shared-sample:";
const QUESTION_PREFIX = "samuel-portal-auto-question:";
const IMPROVEMENT_EVENT = "portal-improvement-change";
const MAX_SAMPLE_BYTES = 32 * 1024;

export const reasons = ["incorrect", "irrelevant", "outdated", "unsupported", "missing-context", "language", "slow"] as const;
export type RatingReason = typeof reasons[number];
export type Rating = { rating: "helpful" | "unhelpful"; reason?: RatingReason };
export type SharedTurn = { user?: string; assistant?: string };
export type Settings = {
  version: typeof IMPROVEMENT_VERSION;
  statistics: boolean;
  manual: boolean;
  automatic: string | null;
};

type SampleKind = "manual" | "automatic";
type Receipt = { id: string; createdAt: string; expiresAt: string };
export type SampleCredential = Receipt & {
  kind: SampleKind;
  deleteKey: string;
  answerKey: string;
  pending: boolean;
};

const defaultSettings: Settings = { version: IMPROVEMENT_VERSION, statistics: false, manual: false, automatic: null };
const defaultSettingsJSON = JSON.stringify(defaultSettings);
const validId = /^[0-9a-f]{32}$/;
const validDeleteKey = /^[0-9a-f]{64}$/;
const matchesSample = (key: string | null) => key?.startsWith(SAMPLE_PREFIX);
const isRelevant = (key: string | null) => key == null || key === IMPROVEMENT_SETTINGS_KEY ||
  key.startsWith(RATING_PREFIX) || matchesSample(key);
const storedSettings = () => read(IMPROVEMENT_SETTINGS_KEY) ?? defaultSettingsJSON;
const defaultSnapshot = () => defaultSettingsJSON;
const emptySnapshot = () => "";
const emptyList = () => "[]";

function subscribe(callback: () => void) {
  const stored = (event: StorageEvent) => {
    if (isRelevant(event.key)) callback();
  };
  window.addEventListener("storage", stored);
  window.addEventListener(IMPROVEMENT_EVENT, callback);
  return () => {
    window.removeEventListener("storage", stored);
    window.removeEventListener(IMPROVEMENT_EVENT, callback);
  };
}

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): boolean {
  try {
    window.localStorage.setItem(key, value);
    if (window.localStorage.getItem(key) !== value) return false;
    window.dispatchEvent(new Event(IMPROVEMENT_EVENT));
    return true;
  } catch {
    return false;
  }
}

function remove(key: string) {
  try {
    window.localStorage.removeItem(key);
    window.dispatchEvent(new Event(IMPROVEMENT_EVENT));
    return true;
  } catch {
    return false;
  }
}

function parseSettings(raw: string): Settings {
  try {
    const value = JSON.parse(raw) as Partial<Settings> | null;
    if (value?.version === IMPROVEMENT_VERSION && typeof value.statistics === "boolean" &&
        typeof value.manual === "boolean" && (value.automatic === null ||
          typeof value.automatic === "string" && validId.test(value.automatic))) {
      return { version: value.version, statistics: value.statistics, manual: value.manual, automatic: value.automatic };
    }
  } catch {
    // Missing or damaged settings disable every form of ongoing contribution.
  }
  return defaultSettings;
}

function randomHex(bytes: number) {
  return Array.from(window.crypto.getRandomValues(new Uint8Array(bytes)), (value) => value.toString(16).padStart(2, "0")).join("");
}

export function readImprovementSettings() {
  return parseSettings(storedSettings());
}

export function useImprovementSettings() {
  return parseSettings(useSyncExternalStore(subscribe, storedSettings, defaultSnapshot));
}

export function updateImprovementSettings(update: Partial<Pick<Settings, "statistics" | "manual">> & { automatic?: boolean }) {
  const { automatic, ...rest } = update;
  try {
    return write(IMPROVEMENT_SETTINGS_KEY, JSON.stringify({
      ...readImprovementSettings(),
      ...rest,
      ...(automatic !== undefined ? { automatic: automatic ? randomHex(16) : null } : {}),
    }));
  } catch {
    return false;
  }
}

export function rememberAutomaticQuestion(id: string, authorization: string) {
  try {
    window.localStorage.setItem(QUESTION_PREFIX + id, authorization);
    return window.localStorage.getItem(QUESTION_PREFIX + id) === authorization;
  } catch {
    return false;
  }
}

export function automaticQuestionAuthorized(id: string, authorization: string) {
  return read(QUESTION_PREFIX + id) === authorization;
}

function parseRating(raw: string): Rating | undefined {
  try {
    const value = JSON.parse(raw) as Partial<Rating> | null;
    if (value?.rating === "helpful" || value?.rating === "unhelpful") {
      return { rating: value.rating, reason: value.reason && reasons.includes(value.reason) ? value.reason : undefined };
    }
  } catch {
    // A missing or damaged local rating has no effect on the chat.
  }
}

export function useLocalRating(answerKey: string) {
  return parseRating(useSyncExternalStore(subscribe, () => read(RATING_PREFIX + answerKey) || "", emptySnapshot));
}

export function saveLocalRating(answerKey: string, rating: Rating) {
  return write(RATING_PREFIX + answerKey, JSON.stringify(rating));
}

function sampleListSnapshot() {
  const credentials: SampleCredential[] = [];
  try {
    const storage = window.localStorage;
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (!key || !matchesSample(key)) continue;
      try {
        const value = JSON.parse(storage.getItem(key) || "null") as Partial<SampleCredential> | null;
        if (value && typeof value.id === "string" && validId.test(value.id) && key === SAMPLE_PREFIX + value.id &&
            typeof value.deleteKey === "string" && validDeleteKey.test(value.deleteKey) &&
            (value.kind === "manual" || value.kind === "automatic") && typeof value.answerKey === "string" &&
            typeof value.pending === "boolean" && typeof value.createdAt === "string" && typeof value.expiresAt === "string" &&
            Number.isFinite(Date.parse(value.createdAt)) && Number.isFinite(Date.parse(value.expiresAt))) {
          credentials.push(value as SampleCredential);
        }
      } catch {
        // A damaged credential cannot be used, but the other credentials can.
      }
    }
  } catch {
    return "[]";
  }
  return JSON.stringify(credentials.sort((left, right) => right.createdAt.localeCompare(left.createdAt)));
}

export function useSharedSamples(): SampleCredential[] {
  return JSON.parse(useSyncExternalStore(subscribe, sampleListSnapshot, emptyList));
}

export function wasAutomaticallyShared(answerKey: string) {
  const samples = JSON.parse(sampleListSnapshot()) as SampleCredential[];
  return samples.some((sample) => sample.answerKey === answerKey && sample.kind === "automatic" && !sample.pending);
}

export function visibleSharedText(message: ChatUIMessage) {
  return message.parts.flatMap((part) => {
    if (part.type !== "text") return [];
    const prefix = part.providerMetadata?.portal?.routeDebugPrefix;
    const text = typeof prefix === "string" && prefix && part.text.startsWith(prefix)
      ? part.text.slice(prefix.length)
      : part.text;
    return [text];
  }).join("\n").trim();
}

export function redactSharedText(text: string) {
  return text
    .replace(/[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi, "[EMAIL]")
    .replace(/(?:\+?\d[ .()-]*){8,15}\d|\b[3689]\d{3}[ -]?\d{4}\b/g, "[PHONE]")
    .replace(/-----BEGIN (?:[A-Z ]*PRIVATE KEY|PGP PRIVATE KEY BLOCK)-----[\s\S]*?(?:-----END (?:[A-Z ]*PRIVATE KEY|PGP PRIVATE KEY BLOCK)-----|$)/gi, "[PRIVATE KEY]")
    .replace(/\b(?:sk-(?:proj-)?|gh[pousr]_|github_pat_|xox[baprs]-|AIza)[a-z0-9_-]{12,}/gi, "[TOKEN]")
    .replace(/\b(?:api[_ -]?key|password|passwd|token|secret|authorization)\s*[:=]\s*(?:bearer\s+)?["']?[a-z0-9_./+=-]{8,}/gi, "[SECRET]");
}

export function pairedQuestion(messages: ChatUIMessage[], index: number) {
  while (index >= 0 && messages[index]?.role !== "user") index--;
  return index >= 0 ? messages[index] : undefined;
}

function originalQuestionID(messages: ChatUIMessage[], question: ChatUIMessage) {
  let current = question;
  let before = messages.indexOf(question);
  while (current.metadata?.retryOf && before > 0) {
    const target = messages.findIndex(({ id }, index) => index < before && id === current.metadata?.retryOf);
    if (target < 0) break;
    const earlier = pairedQuestion(messages, target);
    if (!earlier) break;
    current = earlier;
    before = messages.indexOf(current);
  }
  return current.id;
}

export function reviewTurns(messages: ChatUIMessage[], answerId: string): SharedTurn[] {
  const answerIndex = messages.findIndex((message) => message.id === answerId && message.role === "assistant");
  if (answerIndex < 0) return [];
  const used = new Set<string>();
  const result: SharedTurn[] = [];
  for (let index = answerIndex; index >= 0 && result.length < 3; index--) {
    const answer = messages[index];
    if (answer.role !== "assistant" || answer.metadata?.interrupted) continue;
    const request = pairedQuestion(messages, index - 1);
    if (!request) continue;
    const key = originalQuestionID(messages, request);
    const user = visibleSharedText(request);
    const assistant = visibleSharedText(answer);
    if (!user || !assistant || used.has(key)) continue;
    used.add(key);
    result.push({ user: redactSharedText(user), assistant: redactSharedText(assistant) });
  }
  return result;
}

export type Submission = {
  version: typeof IMPROVEMENT_VERSION;
  id: string;
} & ({ kind: "rating" } & Rating | {
  kind: SampleKind;
  purposes: true;
  deleteKey: string;
  turns: SharedTurn[];
} & Partial<Rating>);

export function createRatingSubmission(rating: Rating): Submission {
  return { version: IMPROVEMENT_VERSION, id: randomHex(16), kind: "rating", ...rating };
}

export function createSample(kind: SampleKind, answerKey: string, turns: SharedTurn[], rating?: Rating) {
  if (new TextEncoder().encode(turns.map(({ user, assistant }) => (user || "") + (assistant || "")).join("")).length > MAX_SAMPLE_BYTES) {
    return;
  }
  try {
    const id = randomHex(16);
    const deleteKey = randomHex(32);
    const created = Date.now();
    const credential: SampleCredential = {
      id, deleteKey, kind, answerKey, pending: true,
      createdAt: new Date(created).toISOString(),
      expiresAt: new Date(created + 30 * 24 * 60 * 60 * 1000).toISOString(),
    };
    if (!write(SAMPLE_PREFIX + id, JSON.stringify(credential))) return;
    const submission: Submission = { version: IMPROVEMENT_VERSION, id, kind, purposes: true, deleteKey, turns, ...rating };
    return { submission, credential };
  } catch {
    return;
  }
}

export function forgetUnsentSample(credential: SampleCredential) {
  remove(SAMPLE_PREFIX + credential.id);
}

export function clearLocalImprovementNotes() {
  try {
    const storage = window.localStorage;
    for (let index = storage.length - 1; index >= 0; index--) {
      const key = storage.key(index);
      if (key && (key.startsWith(RATING_PREFIX) || key.startsWith(QUESTION_PREFIX))) storage.removeItem(key);
    }
    window.dispatchEvent(new Event(IMPROVEMENT_EVENT));
  } catch {
    // The site's history has its own storage lifecycle.
  }
}

export class ImprovementError extends Error {
  constructor(public code: string) {
    super(code);
  }
}

export async function sendImprovement(submission: Submission, credential?: SampleCredential, signal?: AbortSignal) {
  const response = await fetch("/api/improvement", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(submission),
    cache: "no-store",
    credentials: "same-origin",
    signal,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: string } | null;
    if (credential && [400, 403, 413, 415].includes(response.status)) {
      // These responses prove the body was rejected. A failed request without
      // a server response keeps its deletion credential for recovery.
      remove(SAMPLE_PREFIX + credential.id);
    }
    throw new ImprovementError(body?.error ?? "unavailable");
  }
  if (!credential) return;
  const receipt = await response.json() as Receipt;
  if (receipt.id !== credential.id) throw new ImprovementError("unavailable");
  // A concurrent delete may already have cleared the local entry.
  if (read(SAMPLE_PREFIX + credential.id)) {
    write(SAMPLE_PREFIX + credential.id, JSON.stringify({ ...credential, ...receipt, pending: false }));
  }
  return receipt;
}

export async function deleteSharedSample(sample: SampleCredential) {
  const response = await fetch(`/api/improvement/${sample.id}`, {
    method: "DELETE",
    headers: { "X-Improvement-Delete-Key": sample.deleteKey },
    cache: "no-store",
    credentials: "same-origin",
  });
  if (!response.ok) throw new ImprovementError("unavailable");
  if (!remove(SAMPLE_PREFIX + sample.id)) throw new ImprovementError("local-store");
}
