import { describe, expect, it, vi } from "vitest";
import { supplementResearchCandidates } from "@/lib/research-candidates";
import { tokenize } from "@/lib/text";
import type { ReferenceChunk } from "@/lib/types";

vi.mock("server-only", () => ({}));

function chunk(documentId: string, id: string, locator: string, content: string): ReferenceChunk {
  return { documentId, id, title: locator, locator, content, tokens: tokenize(`${locator} ${content}`) };
}

describe("research snapshot recall", () => {
  const school = chunk("generated-martialartschool.stack", "school", "MartialArtSchool",
    "The frontend desktop framework uses React and Wails with a Go backend.");
  const unrelated = chunk("web-ha-ui", "other", "ha-ui",
    "Shared frontend components for building React desktop screens.");
  const proxy = chunk("project-further", "proxy", "HASkinProxy",
    "A protocol translation proxy between Yggdrasil authentication servers and CustomSkinLoader.");
  const wiki = chunk("generated-samuelwiki.stack", "wiki", "SamuelWiki",
    "VitePress serves the guides, reference pages, and changelog for the project.");

  it("adds first-party evidence even when the remote result ranked a different project", () => {
    expect(supplementResearchCandidates("Which frontend and desktop stack does MartialArtSchool use?", [unrelated], [school, proxy]))
      .toEqual([school, unrelated]);
  });

  it("retrieves a distinctive product term without requiring the repository name", () => {
    expect(supplementResearchCandidates("What service bridges CustomSkinLoader authentication?", [], [school, proxy]))
      .toEqual([proxy]);
  });

  it("recovers a named project's static evidence when the remote pool is empty", () => {
    expect(supplementResearchCandidates("What is SamuelWiki built with? Find its VitePress declaration.", [], [wiki]))
      .toEqual([wiki]);
  });

  it("keeps live-only questions and duplicate remote evidence unchanged", () => {
    expect(supplementResearchCandidates("What is the latest SamuelWiki release today?", [], [wiki])).toEqual([]);
    expect(supplementResearchCandidates("What uses VitePress for the SamuelWiki project?",
      [{ ...wiki, id: "web-wiki" }], [wiki])).toHaveLength(1);
  });
});
