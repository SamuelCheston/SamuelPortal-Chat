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
  makeChunk("generated-samuelcheston.readme", "SamuelCheston README",
    "Source: https://github.com/SamuelCheston/SamuelCheston/blob/main/README.md\nI am Samuel. Full-stack developer. MatchCore owner."),
  makeChunk("projects", "Project map",
    "Identity and Minecraft: Armorial-Core and Armorial-WebUI; SamuelCheston is the identity and licensing profile; SamuelClient is the launcher."),
  makeChunk("projects", "Complete project list",
    "ha-ui, ha-assets, Armorial-Core, SamuelClient, MatchCoreArena-Client, MatchCoreArena-MaintenanceView, Silo40"),
  makeChunk("projects", "SamuelClient (Minecraft launcher)",
    "Role: cross-platform Minecraft launcher built with Wails."),
  makeChunk("projects", "MatchCoreArena-Client (player client)",
    "Role: player-facing MatchCoreArena desktop client. Stack: Wails with a Go backend and a React frontend."),
  makeChunk("projects", "MatchCoreArena-MaintenanceView (ops console)",
    "Role: desktop operations console for MatchCoreArena. Stack: Wails v2, React and MUI."),
  makeChunk("projects", "MatchCoreArena-Server (matchmaking core)",
    "Role: MatchCoreArena-Server handles queues, rating and reporting."),
  makeChunk("projects", "Avalon (Rusted Warfare server)",
    "Role: Avalon runs Rusted Warfare servers and the JVM simulation."),
  makeChunk("projects", "Cupbearer (deployment backend)",
    "Role: Cupbearer deploys and supervises services."),
  makeChunk("projects", "MatchCore-Portal (ecosystem portal)",
    "Role: MatchCore-Portal is the ecosystem portal and documentation entry."),
  makeChunk("projects", "Silo40 (simulation game)",
    "Role: Silo40 is a simulation game with multiple endings."),
  makeChunk("project-further", "Armorial-Core (formerly HRPAuth)",
    "Role: the ecosystem's Go identity core and OAuth2 authorization center."),
  makeChunk("generated-samuelcheston.license", "SamuelCheston license", "MIT License\nCopyright (c) 2026 Samuel Chest"),
  makeChunk("generated-armorial-core.license", "Armorial-Core license", "GNU AFFERO GENERAL PUBLIC LICENSE\nVersion 3, 19 November 2007"),
  makeChunk("generated-bedwarsrel-mca.license", "BedwarsRel-MCA license", "GNU GENERAL PUBLIC LICENSE\nVersion 3, 29 June 2007"),
  makeChunk("welcome", "隐私与对话历史", "对话历史只保存在访问者浏览器，可以一键清空。提问会发送给模型服务。"),
  makeChunk("unrelated", "Deployment notes", "Unrelated deployment notes for an external product."),
];

function contents(question: string): string {
  return retrieveReferences(question, corpus).chunks.map((chunk) => chunk.content).join("\n");
}

describe("gap-question evidence routing", () => {
  it("gives identity questions the profile evidence instead of nothing", () => {
    const { chunks } = retrieveReferences("你是独立开发者还是团队？平时怎么安排这些项目？", corpus);
    expect(chunks.length).toBeGreaterThan(0);
    const text = contents("你是独立开发者还是团队？平时怎么安排这些项目？");
    expect(text).toContain("I am Samuel");
    expect(text).toContain("MatchCore owner");
  });

  it("gives contact questions the public GitHub entry", () => {
    const text = contents("怎么联系你？可以找你合作或接外包吗？");
    expect(text).toContain("I am Samuel");
    expect(text).toContain("https://github.com/SamuelCheston/SamuelCheston");
  });

  it("gives licensing questions evidence that licenses differ per repository", () => {
    const text = contents("这些项目开源吗？商用需要遵守什么许可证？");
    expect(text).toContain("MIT License");
    expect(text).toContain("GNU AFFERO GENERAL PUBLIC LICENSE");
    expect(text).toContain("GNU GENERAL PUBLIC LICENSE");
    expect(text).toContain("ha-ui, ha-assets");
  });

  it("gives mobile-app questions the existing desktop clients", () => {
    const text = contents("你有没有开发 iOS 或 Android 原生 App？");
    expect(text).toContain("Wails");
    expect(text).toContain("desktop client");
    expect(text).toContain("desktop operations console");
  });

  it("gives pronoun-only questions project names for clarification", () => {
    for (const question of ["那个项目现在还能用吗？", "它和另一个比哪个更好？"]) {
      const { chunks } = retrieveReferences(question, corpus);
      expect(chunks.length).toBeGreaterThan(0);
      expect(chunks.map((chunk) => chunk.content).join("\n")).toMatch(/Armorial-Core|SamuelClient/);
    }
  });

  it("gives start-here questions representative projects from every series", () => {
    const text = contents("What is this portal, and which projects should I start with?");
    for (const project of [
      "Armorial-Core",
      "Armorial-WebUI",
      "MatchCoreArena-Server",
      "Avalon",
      "Cupbearer",
      "MatchCore-Portal",
      "Silo40",
    ]) {
      expect(text).toContain(project);
    }
  });

  it("does not let a named project question take the license path", () => {
    const { chunks } = retrieveReferences("Armorial-Core 开源吗？", corpus);
    expect(chunks[0]?.locator).toBe("Armorial-Core (formerly HRPAuth)");
    expect(chunks.map((chunk) => chunk.content).join("\n")).not.toContain("I am Samuel");
  });

  it("keeps the privacy/session answer on the welcome chunk", () => {
    const { chunks } = retrieveReferences("session 存在哪？", corpus);
    expect(chunks.map((chunk) => chunk.locator)).toEqual(["隐私与对话历史"]);
  });

  it("does not treat an ordinary client question as a mobile/identity gap", () => {
    expect(retrieveReferences("桌面客户端怎么登录？", corpus).chunks).toHaveLength(0);
  });

  it("does not inject the profile into a portfolio question", () => {
    const text = contents("你的项目有哪些？");
    expect(text).toContain("Armorial-Core");
    expect(text).not.toContain("I am Samuel");
  });
});
