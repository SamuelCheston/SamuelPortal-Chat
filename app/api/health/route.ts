import { getReferenceAgentHealth } from "@/lib/reference-agent-status";
import { loadReferenceCorpus } from "@/lib/references";
import { getRemoteReferenceHealth } from "@/lib/remote-reference-status";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(): Promise<Response> {
  try {
    const corpus = await loadReferenceCorpus();
    return Response.json(
      {
        ok: true,
        referenceCount: new Set(corpus.map((chunk) => chunk.documentId)).size,
        modelMode: process.env.MOCK_MODEL === "true" ? "mock" : process.env.OPENAI_API_KEY?.trim() ? "live" : "unconfigured",
        remoteReferences: getRemoteReferenceHealth(),
        referenceAgent: getReferenceAgentHealth(),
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
        referenceAgent: getReferenceAgentHealth(),
      },
      { status: 500 },
    );
  }
}
