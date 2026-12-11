import { referenceContentQuality } from "@/lib/references";
import { namedProjects } from "@/lib/retrieval";
import { tokenize } from "@/lib/text";
import type { ReferenceChunk } from "@/lib/types";

const SNAPSHOT_LIMIT = 6;
const PROJECT_LIMIT = 3;
const LIVE_ONLY = /\blatest\b|\bright now\b|\btoday\b|\bthis week\b|\bcurrent (?:release|version|status|price)\b|最新|今天|本周|刚刚|此刻|实时/i;

function indexOwner(chunk: ReferenceChunk): string {
  if (chunk.documentId.startsWith("generated-")) return chunk.documentId.slice(10).split(".")[0];
  if (chunk.documentId === "projects" || chunk.documentId === "project-further") {
    return chunk.locator.replace(/\s*[（(][^）)]*[）)]\s*$/, "").toLowerCase();
  }
  return "";
}

function normalizedBody(content: string): string {
  return content.trim().replace(/\s+/g, " ");
}

/** Supplement a remote research round with bounded first-party snapshot evidence. */
export function supplementResearchCandidates(
  query: string,
  remote: ReferenceChunk[],
  corpus: ReferenceChunk[],
): ReferenceChunk[] {
  if (LIVE_ONLY.test(query)) return remote;
  const projects = namedProjects(query).map((project) => project.toLowerCase());
  const terms = [...new Set(tokenize(query))].filter((term) => term.length > 1);
  if (terms.length === 0) return remote;
  const index = corpus.map((chunk) => ({ chunk, owner: indexOwner(chunk) }))
    .filter(({ owner, chunk }) => owner && chunk.status !== "needs-translation");
  const frequencies = new Map(terms.map((term) => [
    term, index.reduce((count, { chunk }) => count + Number(chunk.tokens.includes(term)), 0),
  ]));
  const weights = new Map(terms.map((term) => [
    term, Math.log1p(index.length / (1 + (frequencies.get(term) ?? 0))),
  ]));
  const ranked = index
    .filter(({ owner }) => projects.length === 0 || projects.includes(owner))
    .map(({ owner, chunk }) => {
      const matching = terms.filter((term) => chunk.tokens.includes(term));
      const score = matching.reduce((sum, term) => sum + (weights.get(term) ?? 0), 0);
      const rare = matching.some((term) => term.length >= 4 && (frequencies.get(term) ?? 0) <= 16);
      return { owner, chunk, score, matched: matching.length, rare, quality: referenceContentQuality(chunk) };
    })
    .filter((item) => item.quality > 0 && (item.matched >= 2 || item.rare))
    .sort((left, right) => right.score - left.score || right.quality - left.quality);

  let chosen: ReferenceChunk[];
  if (projects.length > 0) {
    // Reserve the first round for distinct projects before filling the remaining slots.
    const lanes = projects.map((project) => ranked.filter(({ owner }) => owner === project).slice(0, PROJECT_LIMIT));
    chosen = Array.from({ length: PROJECT_LIMIT }, (_, position) => lanes.flatMap((lane) =>
      lane[position] ? [lane[position].chunk] : [])).flat().slice(0, SNAPSHOT_LIMIT);
  } else {
    chosen = ranked.slice(0, SNAPSHOT_LIMIT).map(({ chunk }) => chunk);
  }

  const remoteIds = new Set(remote.map(({ id }) => id));
  const seen = new Set(remote.map(({ content }) => normalizedBody(content)));
  const added = chosen.filter((chunk) => {
    const body = normalizedBody(chunk.content);
    if (remoteIds.has(chunk.id) || seen.has(body)) return false;
    seen.add(body);
    return true;
  });
  return added.length ? [...added, ...remote] : remote;
}
