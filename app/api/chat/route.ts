import { createChatResponse } from "@/lib/chat-response";
import { completeSplitTableSections } from "@/lib/prompt";
import { translateChunksForVisitor } from "@/lib/chunk-translation-cache";
import { getLocale, getTranslations } from "next-intl/server";
import { resolveRetrievalQuery, retrieveReferencesWithMapping } from "@/lib/query-translation";
import { getModel } from "@/lib/model";
import { hasCustomModelConfig, sanitizeModelApiConfig } from "@/lib/model-config";
import { assertPublicModelTarget } from "@/lib/model-target";
import { checkRateLimit, pruneRateLimits } from "@/lib/rate-limit";
import { loadReferenceCorpus } from "@/lib/references";
import { budgetReferenceChunks } from "@/lib/context-budget";
import { researchRemoteReferences } from "@/lib/reference-agent";
import { retrieveRemoteReferences } from "@/lib/remote-references";
import { loadFixedSkill } from "@/lib/skills";
import { filterGenericRemoteChunks, retrieveProactiveReferences, selectLocalEvidence } from "@/lib/proactive-retrieval";
import { contextualizeQuery } from "@/lib/retrieval";
import type { ChatUIMessage, ModelApiConfig, ReferenceChunk } from "@/lib/types";

export const maxDuration = 180;
export const runtime = "nodejs";

const MAX_BODY_BYTES = 32_768;
const rateLimits = new Map<string, { count: number; resetAt: number }>();
let activeRequests = 0;
const MAX_CONCURRENT_REQUESTS = 5;

function jsonError(message: string, status: number, headers?: HeadersInit): Response {
  return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

async function readJsonLimited(request: Request): Promise<unknown> {
  if (!request.body) throw new Error("EMPTY_BODY");
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      throw new Error("BODY_TOO_LARGE");
    }
    text += decoder.decode(value, { stream: true });
  }
  text += decoder.decode();
  return JSON.parse(text) as unknown;
}

function sanitizeMessages(value: unknown): ChatUIMessage[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 40) throw new Error("INVALID_MESSAGES");
  const messages: ChatUIMessage[] = [];
  for (const item of value.slice(-20)) {
    if (!item || typeof item !== "object") continue;
    const candidate = item as { id?: unknown; role?: unknown; parts?: unknown };
    if (
      typeof candidate.id !== "string" ||
      !candidate.id ||
      (candidate.role !== "user" && candidate.role !== "assistant") ||
      !Array.isArray(candidate.parts)
    ) {
      continue;
    }
    const text = candidate.parts
      .filter((part): part is { type: "text"; text: string } =>
        Boolean(part) && typeof part === "object" && (part as { type?: unknown }).type === "text" && typeof (part as { text?: unknown }).text === "string",
      )
      .map((part) => part.text)
      .join("\n")
      .slice(0, 8_000);
    if (text) messages.push({ id: candidate.id.slice(0, 128), role: candidate.role, parts: [{ type: "text", text }] });
  }
  const last = messages.at(-1);
  if (!last || last.role !== "user") throw new Error("INVALID_MESSAGES");
  return messages;
}

function clientKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || request.headers.get("x-real-ip")?.trim() || "local";
}

function trackCompletion(response: Response, onComplete: () => void): Response {
  if (!response.body) {
    onComplete();
    return response;
  }
  const reader = response.body.getReader();
  let completed = false;
  const finish = () => {
    if (!completed) {
      completed = true;
      onComplete();
    }
  };
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          finish();
          controller.close();
        } else {
          controller.enqueue(value);
        }
      } catch (error) {
        finish();
        controller.error(error);
      }
    },
    async cancel(reason) {
      finish();
      await reader.cancel(reason);
    },
  });
  return new Response(body, { status: response.status, headers: response.headers });
}

export async function POST(request: Request): Promise<Response> {
  const locale = await getLocale();
  const t = await getTranslations({ locale, namespace: "Server" });
  pruneRateLimits(rateLimits);
  const limit = checkRateLimit(rateLimits, clientKey(request));
  if (!limit.allowed) {
    return jsonError(t("tooManyRequests"), 429, { "Retry-After": String(limit.retryAfterSeconds) });
  }
  if (activeRequests >= MAX_CONCURRENT_REQUESTS) {
    return jsonError(t("busy"), 503);
  }

  let payload: unknown;
  try {
    payload = await readJsonLimited(request);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message === "BODY_TOO_LARGE") return jsonError(t("bodyTooLarge"), 413);
    if (message === "EMPTY_BODY") return jsonError(t("emptyBody"), 400);
    return jsonError(t("invalidJson"), 400);
  }

  const body = payload && typeof payload === "object" && !Array.isArray(payload)
    ? payload as Record<string, unknown>
    : {};
  let messages: ChatUIMessage[];
  try {
    messages = sanitizeMessages(body.messages);
  } catch {
    return jsonError(t("invalidMessages"), 400);
  }

  let modelConfig: ModelApiConfig | undefined;
  try {
    modelConfig = sanitizeModelApiConfig(body.modelConfig);
    if (modelConfig?.baseUrl) await assertPublicModelTarget(modelConfig.baseUrl);
  } catch {
    return jsonError(t("invalidModelConfig"), 400);
  }

  const question = messages.at(-1)?.parts.find((part) => part.type === "text")?.text.trim() || "";
  if (!question || question.length > 4_000) {
    return jsonError(t("invalidQuestion"), 400);
  }

  let skill;
  try {
    skill = await loadFixedSkill();
  } catch {
    return jsonError(t("skillUnavailable"), 500);
  }

  let corpus;
  try {
    corpus = await loadReferenceCorpus();
  } catch {
    return jsonError(t("referencesUnavailable"), 500);
  }
  const previousQuestion = messages.slice(0, -1).reverse().find((message) => message.role === "user")
    ?.parts.find((part) => part.type === "text")?.text || "";
  const query = contextualizeQuery(question, previousQuestion);
  // Retrieval always resolves against English canonicals; the visitor question
  // itself is preserved for intent detection and for the final answer.
  const routing = await resolveRetrievalQuery(query, { modelConfig });
  // Keep the original question's project-specific evidence and add the mapped
  // English canonical as an increment instead of replacing it.
  let localChunks = retrieveReferencesWithMapping(query, corpus).chunks;
  if (localChunks.length === 0 && routing.query !== query) {
    localChunks = retrieveReferencesWithMapping(routing.query, corpus).chunks;
  }
  // Remote search gets both the original terms and the English canonical, so
  // product/project names are not replaced by generic mapping words.
  const remoteQuery = routing.source === "fallback" ? query : `${query} ${routing.query}`;

  const modelEnabled = process.env.MOCK_MODEL !== "true" || hasCustomModelConfig(modelConfig);
  if (modelEnabled) {
    try {
      getModel(modelConfig);
    } catch {
      return jsonError(t("modelUnconfigured"), 503);
    }
  }

  const timeoutController = new AbortController();
  const timeout = setTimeout(() => timeoutController.abort(), 120_000);
  const signal = AbortSignal.any([request.signal, timeoutController.signal]);
  activeRequests += 1;
  try {
    const proactiveChunks = modelEnabled
      ? await retrieveProactiveReferences(query, localChunks, signal)
      : [];
    const remoteChunks = modelEnabled
      ? await retrieveRemoteReferences(remoteQuery, localChunks, signal)
      : [];
    const researchedChunks = await researchRemoteReferences(query, localChunks, remoteChunks, signal, {
      enabled: modelEnabled,
      modelConfig,
    });
    const mergedChunks: ReferenceChunk[] = [];
    const seen = new Set<string>();
    const localEvidence = selectLocalEvidence(query, localChunks);
    const genericRemoteChunks = filterGenericRemoteChunks(query, localChunks, researchedChunks);
    const remoteEvidence = [...proactiveChunks, ...genericRemoteChunks];
    for (const chunk of [...localChunks, ...remoteEvidence]) {
      if (seen.has(chunk.id)) continue;
      seen.add(chunk.id);
      mergedChunks.push(chunk);
    }
    // Complete split table sections before pruning so the section is whole
    // before any evidence is dropped.
    const completedChunks = completeSplitTableSections(mergedChunks, corpus);
    const remoteIds = new Set(remoteEvidence.map((chunk) => chunk.id));
    const evidenceChunks = localChunks.length > 0 && localEvidence.length === 0
      ? completedChunks.filter((chunk) => remoteIds.has(chunk.id))
      : completedChunks;
    const answerChunks = String(locale).startsWith("zh")
      ? await translateChunksForVisitor(evidenceChunks)
      : evidenceChunks;
    // Budget is the last step: section completion and translation can both grow
    // or reshape evidence, and truncating before them would drop fragments the
    // earlier stages still need. Relevance order is preserved.
    const { chunks } = budgetReferenceChunks(answerChunks);
    const response = await createChatResponse({ messages, question, chunks, locale, signal, skill, modelConfig });
    return trackCompletion(response, () => {
      activeRequests = Math.max(0, activeRequests - 1);
      clearTimeout(timeout);
    });
  } catch {
    activeRequests = Math.max(0, activeRequests - 1);
    clearTimeout(timeout);
    if (signal.aborted) return jsonError(t("timeout"), 504);
    return jsonError(t("generationFailed"), 500);
  }
}
