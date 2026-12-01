import { readFileSync } from "node:fs";
import path from "node:path";

import { getChunkTranslationCacheHealth, getTranslationPrewarmStats } from "@/lib/chunk-translation-cache";
import { getContextBudgetHealth } from "@/lib/context-budget";
import { getQueryRoutingHealth } from "@/lib/query-routing-status";
import { getReferenceAgentHealth } from "@/lib/reference-agent-status";
import { getReferenceLanguageStatus, loadReferenceCorpus } from "@/lib/references";
import { getReferenceSyncHealth } from "@/lib/reference-sync-status";
import { getRemoteReferenceHealth } from "@/lib/remote-reference-status";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// 构建标识：自更新与回滚用它确认“正在运行的到底是哪一版”。
// 进程启动后 BUILD_ID 不会变，模块加载时读一次即可；读不到时返回 null。
function getBuildId(): string | null {
  try {
    const value = readFileSync(path.join(process.cwd(), ".next", "BUILD_ID"), "utf8").trim();
    return value || null;
  } catch {
    return null;
  }
}

const BUILD_ID = getBuildId();

// Server-side model target, without the key itself. Deployment acceptance needs
// to confirm which endpoint and model the process actually picked up; the key
// is only reported as a boolean.
function getModelTargetHealth() {
  const baseUrl = process.env.OPENAI_BASE_URL?.trim() || "https://api.openai.com/v1";
  let baseUrlHost = baseUrl;
  try {
    baseUrlHost = new URL(baseUrl).host;
  } catch {
    // Keep the raw value so a malformed OPENAI_BASE_URL is visible instead of hidden.
  }
  return {
    mode: process.env.MOCK_MODEL === "true" ? "mock" : process.env.OPENAI_API_KEY?.trim() ? "live" : "unconfigured",
    model: process.env.OPENAI_MODEL?.trim() || "gpt-4o-mini",
    baseUrlHost,
    apiKeyConfigured: Boolean(process.env.OPENAI_API_KEY?.trim()),
  };
}

export async function GET(): Promise<Response> {
  const referenceSync = await getReferenceSyncHealth();
  const modelTarget = getModelTargetHealth();
  try {
    const corpus = await loadReferenceCorpus();
    return Response.json(
      {
        ok: true,
        buildId: BUILD_ID,
        referenceCount: new Set(corpus.map((chunk) => chunk.documentId)).size,
        modelMode: modelTarget.mode,
        modelTarget,
        remoteReferences: getRemoteReferenceHealth(),
        referenceSync,
        referenceAgent: getReferenceAgentHealth(),
        contextBudget: getContextBudgetHealth(),
        referenceLanguage: getReferenceLanguageStatus(),
        queryRouting: getQueryRoutingHealth(),
        translationCache: {
          ...getChunkTranslationCacheHealth(),
          prewarm: await getTranslationPrewarmStats(),
        },
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return Response.json(
      {
        ok: false,
        buildId: BUILD_ID,
        referenceCount: 0,
        modelMode: modelTarget.mode,
        modelTarget,
        remoteReferences: getRemoteReferenceHealth(),
        referenceSync,
        referenceAgent: getReferenceAgentHealth(),
        contextBudget: getContextBudgetHealth(),
        referenceLanguage: getReferenceLanguageStatus(),
        queryRouting: getQueryRoutingHealth(),
        translationCache: {
          ...getChunkTranslationCacheHealth(),
          prewarm: await getTranslationPrewarmStats(),
        },
      },
      { status: 500 },
    );
  }
}
