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

  it("prioritizes a named project's stack shard for stack questions", () => {
    const stackCorpus = [
      chunk("generated-scribe.stack", "Scribe technology stack", "Runtime: Go 1.26.11 (from go.mod)\nLanguage: Go (from go.mod)\nFrameworks: Gin (from go.mod)"),
      chunk("generated-other.stack", "Other technology stack", "Runtime: Node.js (from package.json)\nFrameworks: React (from package.json)"),
      chunk("project-further", "Scribe", "Scribe is the migration gateway for the old Yggdrasil root."),
    ];
    for (const question of ["Scribe 用什么技术栈？", "Scribe 的依赖有哪些？", "What is Scribe built with?"]) {
      const result = retrieveReferences(question, stackCorpus);
      expect(result.chunks[0]?.documentId).toBe("generated-scribe.stack");
    }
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

describe("retrieval intent calibration", () => {
  const directoryLocators = ["完整项目清单", "项目文档入口"];

  const typicalQuestions = [
    ["首页推荐·认识门户", "请介绍一下这个个人门户：它是什么，目前公开分享了哪些内容？", "作品总览"],
    ["首页推荐·探索主题", "这个个人门户目前有哪些主题和内容值得了解？", "作品总览"],
    ["首页推荐·快速找到答案", "第一次来到这个个人门户，我该怎样快速找到感兴趣的信息？请给出具体建议。", "作品总览"],
    ["homepage·meet the portal", "Please introduce this personal portal: what is it, and what content is currently shared here?", "作品总览"],
    ["homepage·explore topics", "What topics and projects in this portal are worth exploring?", "作品总览"],
    ["homepage·find answers faster", "I'm new to this personal portal. How can I quickly find the information that interests me? Please give practical suggestions.", "作品总览"],
    ["首页推荐·皮肤站", "我的世界皮肤站由哪些项目组成？它们各自负责什么？", "Minecraft 皮肤站"],
    ["单项目", "Silo40 是什么？", "Silo40"],
  ];

  it.each(typicalQuestions)("puts the real answer first for %s", async (_label, question, expectedLocator) => {
    const corpus = await loadReferenceCorpus();
    const result = retrieveReferences(question, corpus);
    const locators = result.chunks.map(({ locator }) => locator);

    expect(locators[0]).toBe(expectedLocator);
    expect(locators.slice(0, 3)).toContain(expectedLocator);
    for (const directoryLocator of directoryLocators) expect(locators).not.toContain(directoryLocator);
    expect(result.chunks.some(({ documentId }) => documentId === "welcome")).toBe(false);
  });

  it("keeps portfolio-style overview answers short instead of padding with welcome chunks", async () => {
    const corpus = await loadReferenceCorpus();
    const result = retrieveReferences("Samuel有哪些作品", corpus);
    expect(result.chunks.map(({ locator }) => locator)).toEqual([
      "作品总览",
      "Samuel 的项目目录",
      "MatchCore 生态全景",
    ]);
  });

  it("routes privacy questions to the single gated site-info chunk", async () => {
    const corpus = await loadReferenceCorpus();
    const result = retrieveReferences("对话历史保存在哪里？", corpus);
    expect(result.chunks).toHaveLength(1);
    expect(result.chunks[0]?.documentId).toBe("welcome");
    expect(result.chunks[0]?.locator).toBe("隐私与对话历史");
  });

  it("only includes structural directory blocks when explicitly requested", async () => {
    const corpus = await loadReferenceCorpus();
    const completeList = retrieveReferences("列出Samuel的全部项目", corpus);
    expect(completeList.chunks[0]?.locator).toBe("作品总览");
    expect(completeList.chunks.some(({ locator }) => locator === "完整项目清单")).toBe(true);

    const navigation = retrieveReferences("各项目的文档入口在哪里？", corpus);
    expect(navigation.chunks.map(({ locator }) => locator)).toEqual(["项目文档入口"]);
  });
});
