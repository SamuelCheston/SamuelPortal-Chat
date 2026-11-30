import { describe, expect, it } from "vitest";
import { retrieveReferences } from "@/lib/retrieval";
import { tokenize } from "@/lib/text";
import type { ReferenceChunk } from "@/lib/types";

function makeChunk(documentId: string, locator: string, content: string): ReferenceChunk {
  return {
    id: `${documentId}:${locator}`,
    documentId,
    title: locator,
    locator,
    content,
    lang: "en",
    status: "canonical",
    tokens: tokenize(`${locator} ${content}`),
  };
}

const corpus: ReferenceChunk[] = [
  makeChunk("ecosystems", "Design system and front-end assembly", "ha-ui uses Tailwind v4 `--ha-*` tokens and Radix components; ha-assets provides themed SVGs for MatchCoreArena-Client and SamuelClient."),
  makeChunk("project-further", "ha-ui", "Tailwind v4 tokens, Radix interaction primitives and a dark arena style."),
  makeChunk("project-further", "ha-assets", "104 SVGs map to 48 stable IDs for icons, states, flows and ranks."),
  makeChunk("project-further", "MatchCoreArena-MaintenanceView", "Built with Wails v2, React and MUI for match reporting and maintenance."),
  makeChunk("project-further", "SamuelClient", "Cross-platform Minecraft launcher with a React UI."),
  makeChunk("generated-armorial-webui.stack", "package.json", "- Runtime: Node (from package.json)\n- Frameworks: React, MUI (from package.json)"),
  makeChunk("generated-matchcorearena-client.stack", "package.json", "- Runtime: Go (from package.json)\n- Frameworks: React, Wails (from package.json)"),
  makeChunk("generated-samuelclient.stack", "go.mod", "- Runtime: Go (from go.mod)\n- Frameworks: React, Wails (from go.mod)"),
];

describe("front-end / desktop retrieval intent", () => {
  it("injects design system and front-end evidence for Chinese component queries", () => {
    for (const question of [
      "你的前端和桌面端项目主要用什么技术？",
      "有没有桌面客户端",
      "前端用什么写的",
    ]) {
      const { chunks } = retrieveReferences(question, corpus);
      expect(chunks.length).toBe(7);
      const text = chunks.map((chunk) => chunk.content).join("\n");
      expect(text).toMatch(/Tailwind v4/);
      expect(text).toMatch(/Radix/);
      expect(text).toMatch(/React/);
      expect(text).toMatch(/Wails/);
      expect(text).toMatch(/ha-assets/);
      expect(text).toMatch(/MUI/);
    }
  });

  it("does not hijack a named project question", () => {
    const { chunks } = retrieveReferences("SamuelClient 桌面端用什么技术？", corpus);
    expect(chunks.length).toBeLessThan(7);
    expect(chunks[0].locator).toBe("SamuelClient");
  });

  it("does not treat an ordinary client question as a stack question", () => {
    expect(retrieveReferences("桌面客户端怎么登录？", corpus).chunks).toHaveLength(0);
  });
});
