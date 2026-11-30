import { getChunkTranslationCacheHealth, getTranslationPrewarmStats } from "@/lib/chunk-translation-cache";
import { getContextBudgetHealth } from "@/lib/context-budget";
import { getQueryRoutingHealth } from "@/lib/query-routing-status";
import { getReferenceAgentHealth } from "@/lib/reference-agent-status";
import { getReferenceLanguageStatus, loadReferenceCorpus } from "@/lib/references";
import { getReferenceSyncHealth } from "@/lib/reference-sync-status";
import { getRemoteReferenceHealth } from "@/lib/remote-reference-status";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(): Promise<Response> {
  const referenceSync = await getReferenceSyncHealth();
  try {
    const corpus = await loadReferenceCorpus();
    return Response.json(
      {
        ok: true,
        referenceCount: new Set(corpus.map((chunk) => chunk.documentId)).size,
        modelMode: process.env.MOCK_MODEL === "true" ? "mock" : process.env.OPENAI_API_KEY?.trim() ? "live" : "unconfigured",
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
        referenceCount: 0,
        modelMode: "unconfigured",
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
