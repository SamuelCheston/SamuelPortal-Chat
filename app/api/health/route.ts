import { readFileSync } from "node:fs";
import path from "node:path";

import { getChunkTranslationCacheHealth, getTranslationPrewarmStats } from "@/lib/chunk-translation-cache";
import { getContextBudgetHealth } from "@/lib/context-budget";
import { getQueryRoutingHealth } from "@/lib/query-routing-status";
import { getReferenceAgentHealth } from "@/lib/reference-agent-status";
import { getReferenceLanguageStatus, loadReferenceCorpus } from "@/lib/references";
import { getReferenceSyncHealth } from "@/lib/reference-sync-status";
import { getRemoteReferenceHealth } from "@/lib/remote-reference-status";
import { getChatModelTarget, getResearchModelTarget, type ServerModelTarget } from "@/lib/server-model-targets.mjs";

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
function getModelTargetHealth(target: ServerModelTarget) {
  let baseUrlHost = "(invalid URL)";
  try {
    baseUrlHost = new URL(target.baseUrl).host;
  } catch {
    // Keep malformed target values out of the public response.
  }
  return {
    mode: process.env.MOCK_MODEL === "true" ? "mock" : target.configured ? "live" : "unconfigured",
    model: target.model,
    baseUrlHost,
    apiKeyConfigured: Boolean(target.apiKey),
  };
}

export async function GET(): Promise<Response> {
  const referenceSync = await getReferenceSyncHealth();
  const modelTarget = getModelTargetHealth(getChatModelTarget());
  const researchModelTarget = getModelTargetHealth(getResearchModelTarget());
  try {
    const corpus = await loadReferenceCorpus();
    return Response.json(
      {
        ok: true,
        buildId: BUILD_ID,
        referenceCount: new Set(corpus.map((chunk) => chunk.documentId)).size,
        modelMode: modelTarget.mode,
        modelTarget,
        researchModelTarget,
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
        researchModelTarget,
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
