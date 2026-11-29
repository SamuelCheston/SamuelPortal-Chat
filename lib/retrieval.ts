import type { ReferenceChunk } from "@/lib/types";
import { tokenize } from "@/lib/text";

const MIN_SCORE = 0.2;
const MAX_RESULTS = 6;
const MAX_ROUTED_RESULTS = 12;
const RELATIVE_SCORE_RATIO = 0.2;

type EcosystemRoute = {
  pattern: RegExp;
  section: string;
  projects: string[];
  required?: string[];
};

const ECOSYSTEM_ROUTES: EcosystemRoute[] = [
  {
    pattern: /皮肤站|皮肤服务|皮肤生态|minecraft skin|skin (station|site)/i,
    section: "Minecraft 皮肤站",
    projects: ["Armorial-Core", "HRPAuth-Yggdrasil-API", "HASkinLib", "Armorial-WebUI", "HA-WebUI-SDKHandler", "HASkinProxy", "WinnerProxy", "Scribe", "HRPAuth-Velocity", "SamuelClient"],
    required: ["Armorial-Core（原 HRPAuth）", "HRPAuth-Yggdrasil-API", "HASkinLib", "Armorial-WebUI（原 HRPAuth-WebUI）", "HA-WebUI-SDKHandler"],
  },
  {
    pattern: /armorial|hrpauth|身份生态|认证生态|账号生态|oauth/i,
    section: "Armorial 身份生态",
    projects: ["Armorial-Core", "Armorial-WebUI", "HA-WebUI-SDKHandler", "HRPAuth-Legacy", "HRPAuth-Backend-PHP"],
    required: ["Armorial-Core（原 HRPAuth）", "Armorial-WebUI（原 HRPAuth-WebUI）"],
  },
  {
    pattern: /设计系统|前端装配|sdkhandler|ha-ui|ha-assets/i,
    section: "设计系统与前端装配",
    projects: ["ha-ui", "ha-assets", "HA-WebUI-SDKHandler", "Armorial-WebUI"],
    required: ["ha-ui", "ha-assets", "HA-WebUI-SDKHandler"],
  },
  {
    pattern: /我的世界|minecraft|yggdrasil|启动器生态/i,
    section: "Minecraft 认证与账号迁移",
    projects: ["Armorial-Core", "HRPAuth-Yggdrasil-API", "Scribe", "WinnerProxy", "SamuelClient", "HRPAuth-Velocity", "HASkinLib", "HASkinProxy"],
  },
  {
    pattern: /rusted warfare|匹配生态|比赛匹配|评级生态|房间路由/i,
    section: "MatchCoreArena 与 Rusted Warfare",
    projects: ["Avalon", "Avalon-Helper", "Cascade", "MCA-Cascade", "RW-Mod-Injector", "MatchCoreArena-Server", "BedwarsRel-MCA", "MatchCoreArena-Client", "MatchCoreArena-VelocityGate"],
  },
  {
    pattern: /部署生态|制品分发|运维生态|发布体系|ci\/cd/i,
    section: "部署、制品与运维",
    projects: ["MC-Contract", "Cupbearer", "Cupbearer-WebUI", "Tinyvisor", "Grail", "SamuelClient-releaser", "BS2HA"],
  },
  {
    pattern: /模拟游戏生态|游戏引擎|题材框架/i,
    section: "门户、文档与模拟游戏",
    projects: ["Silo40", "MartialArtSchool", "SamuelWiki", "SamuelPortal-Chat"],
  },
  {
    pattern: /门户生态|文档体系|知识库生态/i,
    section: "门户、文档与模拟游戏",
    projects: ["SamuelWiki", "HRPAuth-Wiki", "SamuelPortal-Classic", "SamuelPortal-Chat", "MatchCore-Portal", "SamuelCheston"],
  },
  {
    pattern: /matchcore(?![a-z-])|互联生态|生态全景/i,
    section: "MatchCore 全景",
    projects: ["Armorial-Core", "MatchCoreArena-Server", "Cupbearer", "SamuelWiki"],
  },
];

export type RetrievalResult = {
  chunks: ReferenceChunk[];
};

export function contextualizeQuery(question: string, previousQuestion = ""): string {
  if (!previousQuestion) return question;
  const needsContext = /^(它|它们|这个|那个|其|这时候|那时候|什么时候|何时|呢\b|when\b|what about|tell me more)/i.test(question.trim());
  return needsContext ? `${previousQuestion}\n${question}` : question;
}

function isPortfolioQuery(query: string): boolean {
  return /(有哪些|有什么).{0,8}(作品|项目)|(作品|项目).{0,4}(有哪些|哪些)|作品集|项目列表|(?:全部|所有|完整).{0,4}(作品|项目)|列出.{0,12}(作品|项目)|portfolio|what (?:are your projects|projects do you have|work do you do)|which projects do you have|tell me about your work/i.test(query);
}

function ecosystemRoute(query: string): EcosystemRoute | undefined {
  return ECOSYSTEM_ROUTES.find((route) => route.pattern.test(query));
}

function historySections(query: string): string[] {
  if (!/改名|更名|何时|什么时候|历史|rename|rebrand|when/i.test(query)) return [];
  if (/hrpauth|armorial/i.test(query)) return ["Armorial 品牌时间线"];
  if (/ha-contract|ha-services|hrpauth-spigot|rw-hps|samuelportal/i.test(query)) return ["其他名称沿革"];
  return [];
}

function projectDetails(query: string, corpus: ReferenceChunk[]): ReferenceChunk[] {
  return corpus.filter(({ documentId, locator }) => {
    if (documentId !== "project-further" || locator === "Samuel 项目进一步参考") return false;
    const names = locator.split(/（原 /);
    return names.some((name) => {
      const projectName = name.replace(/）$/, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return new RegExp(`(^|[^a-z0-9])${projectName}([^a-z0-9]|$)`, "i").test(query);
    });
  });
}

function rankChunks(query: string, corpus: ReferenceChunk[]): ReferenceChunk[] {
  const queryTokens = [...new Set(tokenize(query))];
  if (queryTokens.length === 0 || corpus.length === 0) return [];

  const averageLength = corpus.reduce((sum, chunk) => sum + chunk.tokens.length, 0) / corpus.length || 1;
  const documentFrequency = new Map<string, number>();
  for (const token of queryTokens) {
    const frequency = corpus.reduce((sum, chunk) => sum + (chunk.tokens.includes(token) ? 1 : 0), 0);
    documentFrequency.set(token, frequency);
  }

  const k1 = 1.5;
  const b = 0.75;
  const scored = corpus.map((chunk) => {
    const score = queryTokens.reduce((sum, token) => {
      const termFrequency = chunk.tokens.filter((candidate) => candidate === token).length;
      if (termFrequency === 0) return sum;
      const documentsWithTerm = documentFrequency.get(token) || 0;
      const inverseDocumentFrequency = Math.log(1 + (corpus.length - documentsWithTerm + 0.5) / (documentsWithTerm + 0.5));
      const lengthNormalization = termFrequency + k1 * (1 - b + b * chunk.tokens.length / averageLength);
      return sum + inverseDocumentFrequency * ((termFrequency * (k1 + 1)) / lengthNormalization);
    }, 0);
    return { chunk, score };
  });
  const bestScore = scored.reduce((best, { score }) => Math.max(best, score), 0);
  const scoreThreshold = Math.max(MIN_SCORE, bestScore * RELATIVE_SCORE_RATIO);

  return scored
    .filter(({ score }) => score >= scoreThreshold)
    .sort((a, b) => b.score - a.score)
    .map(({ chunk }) => chunk);
}

export function retrieveReferences(query: string, corpus: ReferenceChunk[]): RetrievalResult {
  if (corpus.length === 0) return { chunks: [] };

  const portfolio = isPortfolioQuery(query);
  const route = ecosystemRoute(query);
  const timeline = historySections(query);
  const expandedQuery = [
    query,
    route?.section,
    ...(route?.projects || []),
    ...timeline,
  ].filter(Boolean).join(" ");

  const selected: ReferenceChunk[] = [];
  const seen = new Set<string>();
  const add = (chunk?: ReferenceChunk) => {
    if (!chunk || seen.has(chunk.id)) return;
    seen.add(chunk.id);
    selected.push(chunk);
  };
  const fromDocument = (documentId: string, locator: string) => corpus.find(
    (chunk) => chunk.documentId === documentId && chunk.locator === locator,
  );

  if (portfolio) add(fromDocument("projects", "作品总览"));
  if (portfolio && /全部|完整|所有|\bevery\b|\ball\b/i.test(query)) add(fromDocument("projects", "完整项目清单"));
  for (const section of timeline) add(fromDocument("history", section));
  const details = projectDetails(query, corpus);
  const conceptQuery = /生态|组合|配合|怎么|如何|哪些|哪个|make up|fit together|work with/i.test(query);
  if (!portfolio && timeline.length === 0 && details.length === 1 && !conceptQuery) add(details[0]);
  if (route) add(fromDocument("ecosystems", route.section));
  for (const project of route?.required || []) add(fromDocument("project-further", project));
  if (!route && !portfolio) for (const chunk of details) add(chunk);

  const limit = route ? MAX_ROUTED_RESULTS : portfolio ? 8 : MAX_RESULTS;
  for (const chunk of rankChunks(expandedQuery, corpus)) {
    if (selected.length >= limit) break;
    add(chunk);
  }
  return { chunks: selected };
}
