import { createServer } from "vite";
import path from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { getEncoding } from "js-tiktoken";

// Builds one round of quality-loop requests through the production retrieval
// chain. This module only rebuilds requests; answering and scoring live in
// gate.mjs (automated) or in the isolated sub-session protocol (run.mjs).
//
// Evaluation protocol (fixed): answer each Qxx in its own independent
// sub-session; never batch questions in one session, because evidence
// cross-contamination has produced fabricated facts in earlier rounds.

export async function buildRound({ root, questionsFile = path.join(root, "tools/quality-loop/questions.json"), remoteMode = "on", outDir, log = console.log }) {
  const docsDir = path.join(root, "docs", "research", "2026-11-30-answer-quality-loop");

  const enc = getEncoding("cl100k_base");
  const count = (text) => enc.encode(text).length;

  const server = await createServer({
    configFile: false,
    root,
    logLevel: "silent",
    resolve: {
      alias: {
        "@": root,
        "server-only": path.join(root, "tools/quality-loop/server-only-stub.mjs"),
      },
    },
    server: { middlewareMode: true },
    appType: "custom",
  });

  try {
    const references = await server.ssrLoadModule("/lib/references.ts");
    const retrieval = await server.ssrLoadModule("/lib/retrieval.ts");
    const queryTranslation = await server.ssrLoadModule("/lib/query-translation.ts");
    const chunkTranslation = await server.ssrLoadModule("/lib/chunk-translation-cache.ts");
    const prompt = await server.ssrLoadModule("/lib/prompt.ts");
    const skills = await server.ssrLoadModule("/lib/skills.ts");
    const remote = await server.ssrLoadModule("/lib/remote-references.ts");
    const agent = await server.ssrLoadModule("/lib/reference-agent.ts");
    const proactive = await server.ssrLoadModule("/lib/proactive-retrieval.ts");
    const budget = await server.ssrLoadModule("/lib/context-budget.ts");

    const questions = JSON.parse(await readFile(questionsFile, "utf8"));
    if (!Array.isArray(questions) || questions.length === 0 ||
        questions.some((item) => !item || !/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(item.id ?? "")) ||
        new Set(questions.map(({ id }) => id)).size !== questions.length) {
      throw new Error("invalid question set");
    }
    const corpus = await references.loadReferenceCorpus();
    const skill = await skills.loadFixedSkill();
    const system = prompt.buildSystemPrompt(skill);

    async function buildOne(item) {
      const previousQuestion = item.previousQuestion
        || [...(item.history || [])].reverse().find((message) => message.role === "user")?.text
        || "";
      const query = retrieval.contextualizeQuery(item.question, previousQuestion);
      // Match the production route: retrieval resolves Chinese questions to their
      // English canonical first, and falls back to the original query only when
      // the mapped query returns no local evidence.
      const routing = await queryTranslation.resolveRetrievalQuery(query);
      let localChunks = queryTranslation.retrieveReferencesWithMapping(query, corpus).chunks;
      if (localChunks.length === 0 && routing.query !== query) {
        localChunks = queryTranslation.retrieveReferencesWithMapping(routing.query, corpus).chunks;
      }
      // Remote search keeps the original terms and adds the English canonical, so
      // product/project names are not replaced by generic mapping words.
      const remoteQuery = routing.source === "fallback" ? query : `${query} ${routing.query}`;

      let remoteChunks = [];
      let selectedRemote = [];
      let proactiveChunks = [];
      let remoteError = "";
      if (remoteMode === "on") {
        try {
          const signal = AbortSignal.timeout(180_000);
          proactiveChunks = await proactive.retrieveProactiveReferences(query, localChunks, signal);
          remoteChunks = await remote.retrieveRemoteReferences(remoteQuery, localChunks, signal);
          selectedRemote = await agent.researchRemoteReferences(query, localChunks, remoteChunks, signal, { enabled: false });
        } catch (error) {
          remoteError = String(error?.message || error);
        }
      }

      const seen = new Set();
      const localEvidence = proactive.selectLocalEvidence(query, localChunks);
      const filteredRemote = proactive.filterGenericRemoteChunks(query, localChunks, selectedRemote);
      const remoteEvidence = [...proactiveChunks, ...filteredRemote];
      const mergedChunks = [];
      for (const chunk of [...localChunks, ...remoteEvidence]) {
        if (seen.has(chunk.id)) continue;
        seen.add(chunk.id);
        mergedChunks.push(chunk);
      }
      const completedChunks = prompt.completeSplitTableSections(mergedChunks, corpus);
      const remoteIds = new Set(remoteEvidence.map((chunk) => chunk.id));
      const evidenceChunks = localChunks.length > 0 && localEvidence.length === 0
        ? completedChunks.filter((chunk) => remoteIds.has(chunk.id))
        : completedChunks;
      // Chinese visitors see cached translations of the evidence; run the same
      // translation cache before the budget so evaluation token counts match the
      // production request shape.
      const visitorChunks = /^zh/i.test(item.language || "") || /[\u4e00-\u9fff]/.test(item.question)
        ? await chunkTranslation.translateChunksForVisitor(evidenceChunks)
        : evidenceChunks;
      // Budget is applied last: section completion and translation may add missing
      // fragments.
      const { chunks, stats: evidenceBudget } = budget.budgetReferenceChunks(visitorChunks);
      const context = prompt.buildReferenceContext(chunks, item.question);
      const history = (item.history || []).map((message) => ({
        role: message.role,
        parts: [{ type: "text", text: message.text }],
      }));
      const trimmedHistory = budget.trimHistoryMessages(history);
      const historyText = trimmedHistory.length
        ? trimmedHistory.map((message) => `[${message.role}] ${message.parts[0].text}`).join("\n\n")
        : "(none)";
      const full = [
        "===== SYSTEM =====",
        system,
        "",
        "===== HISTORY =====",
        historyText,
        "",
        "===== USER (final) =====",
        context,
      ].join("\n");

      const chunkMeta = chunks.map((chunk) => ({
        id: chunk.id,
        documentId: chunk.documentId,
        locator: chunk.locator,
        title: chunk.title,
        url: chunk.url || "",
        chars: chunk.content.length,
        tokens: count(chunk.content),
        source: localChunks.some((local) => local.id === chunk.id) ? "local" : "remote",
      }));

      return {
        id: item.id,
        category: item.category,
        language: item.language,
        question: item.question,
        previousQuestion,
        query,
        retrievalQuery: routing.query,
        queryRouting: routing.source,
        queryMappingMatched: routing.matched,
        translatedForVisitor: visitorChunks !== evidenceChunks,
        criteria: item.criteria,
        must: item.must,
        mustNot: item.mustNot,
        gap: item.gap,
        searchRequired: Boolean(item.searchRequired),
        source: item.source || "",
        promptFile: path.join(outDir, "requests", `${item.id}.txt`),
        systemChars: system.length,
        systemTokens: count(system),
        historyChars: historyText.length,
        historyTokens: trimmedHistory.length ? historyText.split("\n\n").reduce((sum, text) => sum + count(text) + 4, 0) : 0,
        contextChars: context.length,
        contextTokens: count(context),
        totalChars: full.length,
        totalTokens: count(full) + 8,
        evidenceBudget,
        localCount: localChunks.length,
        proactiveCount: proactiveChunks.length,
        remoteCandidateCount: remoteChunks.length,
        remoteSelectedCount: selectedRemote.length,
        remoteError,
        chunks: chunkMeta,
        full,
      };
    }

    await mkdir(path.join(outDir, "requests"), { recursive: true });
    await mkdir(docsDir, { recursive: true });

    const results = new Array(questions.length);
    let nextIndex = 0;
    async function worker() {
      while (nextIndex < questions.length) {
        const index = nextIndex;
        nextIndex += 1;
        const item = questions[index];
        const result = await buildOne(item);
        results[index] = result;
        await writeFile(result.promptFile, result.full, "utf8");
        log(`built ${item.id} tokens=${result.totalTokens} local=${result.localCount} remote=${result.remoteSelectedCount}${result.remoteError ? ` err=${result.remoteError}` : ""}`);
      }
    }

    await Promise.all(Array.from({ length: remoteMode === "on" ? 3 : 6 }, worker));

    const clean = results.map((item) => {
      const copy = { ...item };
      delete copy.full;
      return copy;
    });
    await writeFile(path.join(outDir, "meta.json"), JSON.stringify(clean, null, 2), "utf8");
    log(`wrote ${path.join(outDir, "meta.json")}`);
    return { results: clean, systemTokens: count(system), corpusSize: corpus.length };
  } finally {
    await server.close();
  }
}
