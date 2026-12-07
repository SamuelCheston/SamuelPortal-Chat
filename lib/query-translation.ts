import { contentProjects } from "@/lib/content-config";
import {
  isQueryModelTranslationEnabled,
  recordQueryRouting,
  type QueryRoutingSource,
} from "@/lib/query-routing-status";
import { runInteractiveResearch } from "@/lib/research-model-queue";
import { retrieveReferences, type RetrievalResult } from "@/lib/retrieval";
import type { ReferenceChunk } from "@/lib/types";

type QueryMappingRule = {
  id: string;
  pattern: RegExp;
  terms: string;
};

const CJK = /[\u3400-\u9fff\uf900-\ufaff]/;
const LATIN_TERM = /[A-Za-z][A-Za-z0-9]*(?:[-_][A-Za-z0-9]+)*/g;
const QUERY_STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "can", "do", "does", "for", "from",
  "how", "in", "is", "it", "me", "of", "on", "or", "please", "tell", "that", "the",
  "this", "to", "what", "when", "where", "which", "who", "why", "with", "you", "your",
]);

// Zero-cost Chinese -> English retrieval vocabulary. Rules are matched against
// the visitor question; hit terms replace the Chinese query for English
// canonical search. A miss keeps the original question untouched.
const QUERY_MAPPING_RULES: QueryMappingRule[] = [
  {
    id: "frontend",
    pattern: /前端|界面|前端界面/,
    terms: "frontend interface ui web",
  },
  {
    id: "backend",
    pattern: /后端|服务端/,
    terms: "backend server service",
  },
  {
    id: "desktop",
    pattern: /桌面端|桌面客户端|桌面版|桌面/,
    terms: "desktop client",
  },
  {
    id: "client",
    pattern: /客户端|启动器/,
    terms: "client client-side launcher",
  },
  {
    id: "webui",
    pattern: /webui|web ui/i,
    terms: "webui web ui browser",
  },
  {
    id: "cli",
    pattern: /命令行|终端界面|tui|cli/i,
    terms: "command line cli tui terminal",
  },
  {
    id: "technology-stack",
    pattern: /技术栈|技术选型|技术架构|(?:什么|哪些)技术|用的(?:什么|哪些)(?:技术|语言|框架|库|依赖)|用什么(?:写|做|开发|实现|搭建)|(?:什么|哪些)(?:语言|框架|库)|依赖|第三方(?:库|依赖)|框架|构建工具/,
    terms: "technology stack dependencies frameworks languages build tools",
  },
  {
    id: "deployment",
    pattern: /部署|发布|上线|回滚|制品|运维|持续集成|持续交付|ci\/cd|构建流水线/,
    terms: "deployment release rollback artifacts operations ci cd pipeline",
  },
  {
    id: "rename",
    pattern: /改名|更名|重命名|旧名|原名|前身|品牌|沿革|改名历史|历史/,
    terms: "rename rebrand former name history timeline",
  },
  {
    id: "skin-station",
    pattern: /皮肤站|皮肤|纹理|披风|材质/,
    terms: "minecraft skin station texture upload profile",
  },
  {
    id: "authentication",
    pattern: /认证|鉴权|登录|登陆|账号|帐户|账户|令牌|oauth|单点登录|会话/,
    terms: "authentication account oauth token session login",
  },
  {
    id: "ecosystem",
    pattern: /生态|组合|配合|协作|关系|全景|架构图|怎么连/,
    terms: "ecosystem architecture overview components relationships",
  },
  {
    id: "tooling",
    pattern: /工具|组件|服务|中间件/,
    terms: "tools components services middleware",
  },
  {
    id: "freshness",
    pattern: /最新|近期|现在|目前|实时|当前/,
    terms: "latest current recent release",
  },
  {
    id: "portal",
    pattern: /门户|网站|本站|这个站|作品集|项目清单|作品列表|作品总览/,
    terms: "portal projects portfolio site overview",
  },
  {
    id: "simulation",
    pattern: /游戏|模拟|引擎|题材|剧本|结局|剧情/,
    terms: "simulation game engine scenario story endings",
  },
  {
    id: "matchmaking",
    pattern: /匹配|排位|评级|房间|路由|竞技|对局/,
    terms: "matchmaking rating room routing arena match",
  },
  {
    id: "documentation",
    pattern: /文档|资料|知识库|百科|wiki/i,
    terms: "documentation wiki knowledge base reference",
  },
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Project names are already English, but historical aliases (HRPAuth, HA-Contract,
// HA-Services-Deployer, ...) should resolve to the current canonical name so
// remote search hits the repository that exists today.
const PROJECT_ALIAS_RULES: QueryMappingRule[] = contentProjects.flatMap((project) =>
  project.aliases.map((alias) => ({
    id: `project-alias:${alias}`,
    // Do not match an alias inside a longer repository id such as
    // "HRPAuth-Backend-PHP" when only "HRPAuth" is the old name.
    pattern: new RegExp(`(^|[^a-z0-9_-])${escapeRegExp(alias)}(?=$|[^a-z0-9_-])`, "i"),
    terms: project.name,
  })),
);

const MAPPING_RULES = [...PROJECT_ALIAS_RULES, ...QUERY_MAPPING_RULES];

export type QueryMapping = {
  query: string;
  matched: string[];
};

export function hasCjk(text: string): boolean {
  return CJK.test(text);
}

function latinTerms(query: string): string[] {
  const terms = (query.match(LATIN_TERM) || []).filter((term) => {
    const lower = term.toLowerCase();
    return lower.length > 1 && !QUERY_STOP_WORDS.has(lower);
  });
  return terms.filter((term, index) => terms.findIndex((other) => other.toLowerCase() === term.toLowerCase()) === index);
}

const COMPONENT_RULE_IDS = new Set(["frontend", "backend", "desktop", "client", "webui", "cli"]);

export function mapQueryToEnglish(query: string): QueryMapping {
  const matches = MAPPING_RULES.filter((rule) => rule.pattern.test(query));
  if (matches.length === 0) return { query, matched: [] };

  // Component-position words are more specific than the generic stack rule.
  // "前端用什么写的" should retrieve frontend evidence, not enter the stack
  // branch that requires per-project stack shards.
  const componentHit = matches.some((rule) => COMPONENT_RULE_IDS.has(rule.id));
  const effective = componentHit && matches.length > 1
    ? matches.filter((rule) => rule.id !== "technology-stack")
    : matches;

  const terms: string[] = [];
  const addTerms = (value: string) => {
    for (const term of value.split(/\s+/)) {
      if (term) terms.push(term);
    }
  };
  for (const rule of effective) addTerms(rule.terms);

  // Keep names, repository ids and version strings from the original question.
  for (const term of latinTerms(query)) addTerms(term);

  const unique = terms.filter((term, index) =>
    terms.findIndex((other) => other.toLowerCase() === term.toLowerCase()) === index);
  return { query: unique.join(" "), matched: effective.map((rule) => rule.id) };
}

async function translateQueryWithModel(
  query: string,
  signal?: AbortSignal,
): Promise<string | undefined> {
  const [{ generateText }, { getResearchModel }] = await Promise.all([
    import("ai"),
    import("@/lib/model"),
  ]);
  const timeout = AbortSignal.timeout(5_000);
  const result = await runInteractiveResearch(() => generateText({
    model: getResearchModel(),
    system: "Translate the user's question into a short English search query. Keep project names, repository names, product names and version numbers unchanged. Output only the English query, no explanation.",
    prompt: query,
    temperature: 0,
    maxOutputTokens: 120,
    maxRetries: 0,
    abortSignal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  }));
  const text = result.text.trim().replace(/\s+/g, " ");
  if (!text || hasCjk(text)) return undefined;
  return text;
}

export type RetrievalQueryResolution = {
  query: string;
  source: QueryRoutingSource;
  matched: string[];
};

// Resolve the query used for English canonical retrieval. Mapping is free and
// always tried first. The model fallback only runs when explicitly enabled, so
// default deployments keep their current cost profile.
export async function resolveRetrievalQuery(
  question: string,
  options: {
    signal?: AbortSignal;
    translate?: (query: string) => Promise<string | undefined>;
  } = {},
): Promise<RetrievalQueryResolution> {
  const mapping = mapQueryToEnglish(question);
  if (mapping.matched.length > 0) {
    recordQueryRouting({ source: "mapped", matched: mapping.matched });
    return { query: mapping.query, source: "mapped", matched: mapping.matched };
  }

  if (!hasCjk(question)) {
    return { query: question, source: "fallback", matched: [] };
  }

  if (isQueryModelTranslationEnabled() && process.env.MOCK_MODEL !== "true" && !options.signal?.aborted) {
    try {
      const translated = await (options.translate
        ? options.translate(question)
        : translateQueryWithModel(question, options.signal));
      if (translated) {
        recordQueryRouting({ source: "model" });
        return { query: translated, source: "model", matched: [] };
      }
    } catch {
      // Model translation is optional; fall through to the original query.
    }
  }

  recordQueryRouting({ source: "fallback" });
  return { query: question, source: "fallback", matched: [] };
}

// Synchronous local retrieval helper: the original question stays the primary
// retrieval and its chunks keep their order; the mapped English canonical only
// contributes additional chunks. This keeps project-specific evidence that the
// generic mapping words would otherwise replace.
export function retrieveReferencesWithMapping(question: string, corpus: ReferenceChunk[]): RetrievalResult {
  const original = retrieveReferences(question, corpus);
  const mapping = mapQueryToEnglish(question);
  if (mapping.matched.length === 0 || mapping.query === question) return original;
  const mapped = retrieveReferences(mapping.query, corpus);
  if (mapped.chunks.length === 0) return original;

  const merged: ReferenceChunk[] = [];
  const seen = new Set<string>();
  for (const chunk of [...original.chunks, ...mapped.chunks]) {
    if (seen.has(chunk.id)) continue;
    seen.add(chunk.id);
    merged.push(chunk);
  }
  return { chunks: merged };
}
