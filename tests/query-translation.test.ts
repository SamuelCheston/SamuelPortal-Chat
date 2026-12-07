import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadReferenceCorpus } from "@/lib/references";
import { retrieveReferences } from "@/lib/retrieval";
import { mapQueryToEnglish, resolveRetrievalQuery, retrieveReferencesWithMapping } from "@/lib/query-translation";
import { getQueryRoutingHealth, resetQueryRoutingStatus } from "@/lib/query-routing-status";
import { tokenize } from "@/lib/text";
import type { ReferenceChunk } from "@/lib/types";

vi.mock("server-only", () => ({}));

function stackChunk(project: string, language: string, framework: string): ReferenceChunk {
  const id = `generated-${project}.stack`;
  const content = `Runtime: ${language} (from go.mod)\nLanguage: ${language} (from go.mod)\nFrameworks: ${framework} (from go.mod)\nDependencies: ${framework} (from go.mod)`;
  return {
    id,
    documentId: id,
    title: `${project} technology stack`,
    locator: `${project} technology stack`,
    content,
    lang: "en",
    status: "canonical",
    tokens: tokenize(`${project} technology stack ${content}`),
  };
}

// Generic Chinese questions without project names. These are the questions the
// mapping layer is meant to rescue from English-only canonical retrieval.
const genericQuestions = [
  "技术栈是什么？",
  "依赖了哪些第三方库？",
  "部署流程是怎样的？",
  "怎么发布和回滚版本？",
  "改名历史是怎样的？",
  "皮肤站怎么上传皮肤？",
  "认证和登录怎么实现？",
  "这个生态里的组件如何配合？",
  "匹配和房间路由怎么工作？",
  "游戏引擎支持哪些题材和结局？",
];

// Q09-style component-position words: previously local hits were zero and the
// answer degraded to "no material".
const componentQuestions = [
  "前端用什么写的？",
  "有没有桌面客户端？",
  "后端服务端是什么技术？",
  "WebUI 怎么实现？",
  "有没有命令行工具或 TUI？",
  "界面和桌面端怎么分工？",
];

// The six homepage suggested prompts (Chinese locale).
const homepageQuestions = [
  "请介绍一下这个个人门户：它是什么，目前公开分享了哪些内容？",
  "这个个人门户目前有哪些主题和内容值得了解？",
  "第一次来到这个个人门户，我该怎样快速找到感兴趣的信息？请给出具体建议。",
  "我的世界皮肤站由哪些项目组成？它们各自负责什么？",
  "Armorial 身份生态由哪些项目组成？它们如何配合？",
  "HRPAuth 是什么时候改名为 Armorial 的？",
];

type Measurement = {
  question: string;
  matched: string[];
  baseline: number;
  local: number;
  mapped: number;
  after: number;
};

function measure(corpus: Awaited<ReturnType<typeof loadReferenceCorpus>>, question: string): Measurement {
  const mapping = mapQueryToEnglish(question);
  const baseline = retrieveReferences(question, corpus).chunks.length;
  const mapped = mapping.matched.length > 0 ? retrieveReferences(mapping.query, corpus).chunks.length : 0;
  const after = retrieveReferencesWithMapping(question, corpus).chunks.length;
  return { question, matched: mapping.matched, baseline, local: after, mapped, after };
}

function report(label: string, measurements: Measurement[]): void {
  console.info(`\n[${label}]`);
  for (const item of measurements) {
    console.info(
      `${item.baseline > 0 ? "命中" : "空结果"} -> ${item.after > 0 ? "命中" : "空结果"}` +
      ` | 映射=${item.matched.length > 0 ? item.matched.join(",") : "无"} | 原查询段=${item.baseline} 映射段=${item.mapped} 最终段=${item.after} | ${item.question}`,
    );
  }
}

describe("Chinese query -> English mapping", () => {
  beforeEach(() => {
    resetQueryRoutingStatus();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("covers generic Chinese questions and never loses local evidence", async () => {
    const corpus = await loadReferenceCorpus();
    const measurements = genericQuestions.map((question) => measure(corpus, question));
    report("10 个中文泛问", measurements);

    const hits = measurements.filter((item) => item.matched.length > 0).length;
    const baselineHits = measurements.filter((item) => item.baseline > 0).length;
    const afterHits = measurements.filter((item) => item.after > 0).length;
    const stillEmpty = measurements.filter((item) => item.after === 0).map((item) => item.question);
    console.info(`[10 个中文泛问] 映射命中 ${hits}/${measurements.length}，本地英文证据 ${baselineHits} -> ${afterHits}`);
    console.info(`[10 个中文泛问] 映射后仍空结果 ${stillEmpty.length} 题：${stillEmpty.join(" / ") || "无"}`);

    expect(hits).toBe(genericQuestions.length);
    expect(afterHits).toBeGreaterThan(baselineHits);
    expect(stillEmpty.length).toBeLessThanOrEqual(2);
  });

  it("maps component-position words and lifts local hits from zero", async () => {
    const corpus = await loadReferenceCorpus();
    const measurements = componentQuestions.map((question) => measure(corpus, question));
    report("组件位置词", measurements);

    const baselineHits = measurements.filter((item) => item.baseline > 0).length;
    const afterHits = measurements.filter((item) => item.after > 0).length;
    console.info(`[组件位置词] 本地命中 ${baselineHits} -> ${afterHits}（共 ${measurements.length} 题）`);

    expect(measurements.every((item) => item.matched.length > 0)).toBe(true);
    expect(afterHits).toBeGreaterThan(baselineHits);
  });

  it("maps all six homepage suggestions to English evidence", async () => {
    const corpus = await loadReferenceCorpus();
    const measurements = homepageQuestions.map((question) => measure(corpus, question));
    report("首页 6 个推荐问题", measurements);

    for (const item of measurements) {
      expect(item.matched.length).toBeGreaterThan(0);
      expect(item.mapped).toBeGreaterThan(0);
      expect(item.after).toBeGreaterThan(0);
    }
  });

  it("routes the deployment/artifact ecosystem question without a project name", async () => {
    const corpus = await loadReferenceCorpus();
    const question = "你的部署与制品发布生态有哪些工具？";
    const mapping = mapQueryToEnglish(question);
    const result = retrieveReferences(mapping.query, corpus);
    console.info(`[部署与制品泛问] 映射=${mapping.matched.join(",")} 段数=${result.chunks.length} 首段=${result.chunks[0]?.locator}`);

    expect(mapping.matched).toContain("deployment");
    expect(mapping.matched).toContain("ecosystem");
    expect(result.chunks.length).toBeGreaterThan(0);
  });

  it("recalls stack shards across projects for generic stack questions", () => {
    const corpus = [
      stackChunk("alpha", "Go", "Gin"),
      stackChunk("beta", "TypeScript", "React"),
      stackChunk("gamma", "Rust", "Axum"),
      stackChunk("delta", "PHP", "Laravel"),
    ];
    for (const question of ["技术栈是什么？", "依赖了哪些第三方库？", "这些项目都用什么技术？"]) {
      const result = retrieveReferencesWithMapping(question, corpus);
      expect(result.chunks.length).toBeGreaterThanOrEqual(3);
      expect(new Set(result.chunks.map((chunk) => chunk.documentId)).size).toBeGreaterThanOrEqual(2);
    }
    expect(retrieveReferencesWithMapping("火星基地的供电功率是多少？", corpus).chunks).toHaveLength(0);
  });

  it("keeps project-specific evidence and adds mapped chunks as an increment", () => {
    const project: ReferenceChunk = {
      id: "projects-deployment",
      documentId: "projects",
      title: "Armorial 项目的部署流程",
      locator: "Armorial 项目的部署流程",
      content: "这个项目的部署流程是先在测试环境发布，再回滚验证。",
      lang: "zh",
      status: "canonical",
      tokens: tokenize("这个项目 部署 流程 发布 回滚 测试环境"),
    };
    const mapped: ReferenceChunk = {
      id: "generated-deployment",
      documentId: "generated-deployment",
      title: "Deployment pipeline",
      locator: "Deployment pipeline",
      content: "Deployment pipeline with release, rollback and environment checks.",
      lang: "en",
      status: "canonical",
      tokens: tokenize("deployment pipeline release rollback environment checks"),
    };
    const result = retrieveReferencesWithMapping("这个项目的部署流程是怎样的？", [project, mapped]);
    expect(result.chunks[0].id).toBe("projects-deployment");
    expect(result.chunks.map((chunk) => chunk.id)).toContain("generated-deployment");
  });

  it("keeps the original question when no mapping rule matches", () => {
    expect(mapQueryToEnglish("火星基地的供电功率是多少？")).toEqual({
      query: "火星基地的供电功率是多少？",
      matched: [],
    });
  });

  it("does not rewrite an alias that is only a prefix of a longer repository id", () => {
    const mapping = mapQueryToEnglish("HRPAuth-Backend-PHP 和 HRPAuth-Core 有什么区别？");
    expect(mapping.matched).not.toContain("project-alias:HRPAuth");
    expect(mapping.query).toContain("HRPAuth-Backend-PHP");
    expect(mapping.query).toContain("HRPAuth-Core");
  });

  it("records mapped / model / fallback outcomes for health", async () => {
    const mapped = await resolveRetrievalQuery("部署流程是怎样的？");
    expect(mapped.source).toBe("mapped");

    const fallback = await resolveRetrievalQuery("火星基地的供电功率是多少？");
    expect(fallback.source).toBe("fallback");

    vi.stubEnv("QUERY_MODEL_TRANSLATION", "true");
    const model = await resolveRetrievalQuery("火星基地的供电功率是多少？", {
      translate: async () => "mars base power supply wattage",
    });
    expect(model.source).toBe("model");

    const health = getQueryRoutingHealth();
    expect(health.total).toBe(3);
    expect(health.mapped).toBe(1);
    expect(health.model).toBe(1);
    expect(health.fallback).toBe(1);
    expect(health.modelTranslationEnabled).toBe(true);
  });

  it("does not call the model translator when the switch is off", async () => {
    const translate = vi.fn(async () => "unused");
    const result = await resolveRetrievalQuery("火星基地的供电功率是多少？", { translate });
    expect(result.source).toBe("fallback");
    expect(translate).not.toHaveBeenCalled();
  });

  it("sends optional model rewrites to the server research target", async () => {
    vi.stubEnv("MOCK_MODEL", "false");
    vi.stubEnv("QUERY_MODEL_TRANSLATION", "true");
    vi.stubEnv("RESEARCH_OPENAI_BASE_URL", "https://research.example.com/v1");
    vi.stubEnv("RESEARCH_OPENAI_MODEL", "query-model");
    vi.stubEnv("RESEARCH_OPENAI_API_KEY", "research-key");
    const fetchMock = vi.fn<typeof fetch>(async () => Response.json({
      id: "completion",
      model: "query-model",
      choices: [{
        index: 0,
        message: { role: "assistant", content: "mars base power supply wattage" },
        finish_reason: "stop",
      }],
      usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 },
    }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const routing = await resolveRetrievalQuery("火星基地的供电功率是多少？");
      expect(routing).toMatchObject({ source: "model", query: "mars base power supply wattage" });
      expect(fetchMock).toHaveBeenCalledOnce();
      const [url, init] = fetchMock.mock.calls[0];
      expect(String(url)).toBe("https://research.example.com/v1/chat/completions");
      expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer research-key");
      expect(JSON.parse(String(init?.body)).model).toBe("query-model");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
