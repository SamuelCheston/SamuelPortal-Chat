import { describe, expect, it, vi } from "vitest";
import { loadReferenceCorpus, loadReferenceSources } from "@/lib/references";
import { contextualizeQuery, retrieveReferences } from "@/lib/retrieval";
import { tokenize } from "@/lib/text";
import type { ReferenceChunk } from "@/lib/types";

vi.mock("server-only", () => ({}));

function chunk(id: string, title: string, content: string): ReferenceChunk {
  return {
    id,
    documentId: id,
    title,
    locator: title,
    content,
    tokens: [...tokenize(title), ...tokenize(title), ...tokenize(content)],
  };
}

describe("reference retrieval", () => {
  const corpus = [
    chunk("portal", "关于 Samuel 的个人门户", "这是 Samuel 的个人门户，访问者可以直接询问公开分享的作品、生态与游戏。"),
    chunk("privacy", "隐私与对话存储", "对话历史只保存在访问者浏览器，可以一键清空。提问会发送给模型服务。"),
    chunk("unrelated", "咖啡冲煮", "水温、研磨粗细和萃取时间会影响咖啡风味。"),
  ];

  it("finds relevant Chinese references", () => {
    const result = retrieveReferences("对话历史保存在哪里？", corpus);
    expect(result.chunks[0]?.documentId).toBe("privacy");
  });

  it("finds a useful reference for the portal suggestion", () => {
    const result = retrieveReferences("请介绍一下这个个人门户", corpus);
    expect(result.chunks[0]?.documentId).toBe("portal");
  });

  it("returns no references for an unsupported question", () => {
    expect(retrieveReferences("火星基地的供电功率是多少？", corpus)).toEqual({ chunks: [] });
  });

  it("limits results", () => {
    const result = retrieveReferences("资料 回答 来源 对话 历史 引用 核查", corpus);
    expect(result.chunks.length).toBeLessThanOrEqual(6);
  });

  it("carries project context into short follow-up questions", () => {
    expect(contextualizeQuery("它什么时候改名？", "HRPAuth 是什么项目？")).toContain("HRPAuth 是什么项目？");
    expect(contextualizeQuery("Silo40 是什么？", "HRPAuth 是什么项目？")).toBe("Silo40 是什么？");
  });
});

describe("published portal references", () => {
  it("extracts a deduplicated URL whitelist with project context", async () => {
    const sources = await loadReferenceSources();
    const urls = sources.map(({ url }) => url);
    expect(new Set(urls).size).toBe(urls.length);
    expect(sources.length).toBeGreaterThan(100);
    expect(sources).toEqual(expect.arrayContaining([
      expect.objectContaining({
        url: "https://github.com/CoreMatch/Armorial-Core/tree/main/knowledge",
        context: expect.stringContaining("Armorial-Core"),
      }),
      expect.objectContaining({
        url: "https://github.com/CoreMatch/Scribe/blob/main/docs/adr/ADR-0001-lazy-migration.md",
        context: expect.stringContaining("Scribe"),
      }),
    ]));
    expect(urls.every((url) => url.startsWith("https://github.com/"))).toBe(true);
  });

  it("explains the portfolio by series without dumping the full project list", async () => {
    const corpus = await loadReferenceCorpus();
    const result = retrieveReferences("Samuel有哪些作品", corpus);
    expect(result.chunks[0]?.locator).toBe("作品总览");
    expect(result.chunks.some(({ locator }) => locator === "完整项目清单")).toBe(false);
  });

  it("explains an English portfolio question by series", async () => {
    const corpus = await loadReferenceCorpus();
    const result = retrieveReferences("What projects do you have?", corpus);
    expect(result.chunks[0]?.locator).toBe("作品总览");
    expect(result.chunks.some(({ locator }) => locator === "完整项目清单")).toBe(false);
  });

  it("includes the complete project list only when requested", async () => {
    const corpus = await loadReferenceCorpus();
    const result = retrieveReferences("列出Samuel的全部项目", corpus);
    expect(result.chunks.some(({ locator }) => locator === "完整项目清单")).toBe(true);
  });

  it("explains Armorial at the ecosystem level", async () => {
    const corpus = await loadReferenceCorpus();
    const result = retrieveReferences("何为armorial", corpus);
    expect(result.chunks[0]?.locator).toBe("Armorial 身份生态");
  });

  it("retrieves the confirmed Armorial brand timeline", async () => {
    const corpus = await loadReferenceCorpus();
    const result = retrieveReferences("HRPAuth什么时候改名为Armorial", corpus);
    expect(result.chunks[0]?.locator).toBe("Armorial 品牌时间线");
    expect(result.chunks[0]?.content).toContain("2026-11-25");
    expect(result.chunks[0]?.content).toContain("服务拆分，不是改名");
  });

  it("retrieves the complete skin-site main chain and optional components", async () => {
    const corpus = await loadReferenceCorpus();
    const result = retrieveReferences("我的世界皮肤站是哪个项目", corpus);
    expect(result.chunks[0]?.locator).toBe("Minecraft 皮肤站");
    for (const project of ["Armorial-Core（原 HRPAuth）", "HRPAuth-Yggdrasil-API", "HASkinLib", "Armorial-WebUI（原 HRPAuth-WebUI）", "HA-WebUI-SDKHandler"]) {
      expect(result.chunks.some(({ documentId, locator }) => documentId === "project-further" && locator === project)).toBe(true);
    }
    expect(result.chunks.some(({ locator }) => locator === "Avalon")).toBe(false);
  });

  it("routes other ecosystem questions to their concept material", async () => {
    const corpus = await loadReferenceCorpus();
    expect(retrieveReferences("MatchCoreArena 和 Rusted Warfare 怎么组合？", corpus).chunks[0]?.locator).toBe("MatchCoreArena 与 Rusted Warfare");
    expect(retrieveReferences("你的部署与制品发布生态有哪些工具？", corpus).chunks[0]?.locator).toBe("部署、制品与运维");
    expect(retrieveReferences("前端设计系统和 SDK 如何装配？", corpus).chunks[0]?.locator).toBe("设计系统与前端装配");
  });

  it("prioritizes a named project's further reference", async () => {
    const corpus = await loadReferenceCorpus();
    const result = retrieveReferences("Silo40 的 ADR 和知识库资料入口在哪里？", corpus);
    expect(result.chunks[0]?.locator).toBe("Silo40");
    expect(retrieveReferences("Armorial-Core 是什么项目？", corpus).chunks[0]?.locator).toBe("Armorial-Core（原 HRPAuth）");
    expect(retrieveReferences("MatchCoreArena-Server 是什么项目？", corpus).chunks[0]?.locator).toBe("MatchCoreArena-Server");
  });

  it("provides further references for every catalogued project", async () => {
    const corpus = await loadReferenceCorpus();
    const projectNames = corpus
      .find(({ documentId, locator }) => documentId === "projects" && locator === "完整项目清单")
      ?.content.replace(/^## 完整项目清单\s*/, "").split("、") || [];
    const furtherProjects = corpus
      .filter(({ documentId }) => documentId === "project-further")
      .map(({ locator }) => locator.replace(/（原 .*$/, ""))
      .filter((locator) => locator !== "Samuel 项目进一步参考");
    expect(projectNames).toHaveLength(43);
    expect(furtherProjects).toEqual(expect.arrayContaining(projectNames));
    const ecosystemText = corpus
      .filter(({ documentId }) => documentId === "ecosystems")
      .map(({ content }) => content)
      .join("\n");
    for (const project of projectNames) expect(ecosystemText).toContain(project);
  });

  it("still rejects unrelated questions", async () => {
    const corpus = await loadReferenceCorpus();
    expect(retrieveReferences("火星基地的供电功率是多少？", corpus).chunks).toHaveLength(0);
  });
});
