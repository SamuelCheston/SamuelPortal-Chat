import { isPortalHealthQuery, isSpoilerFreeSiloEndingQuery } from "@/lib/prompt";
import type { ReferenceChunk } from "@/lib/types";
import { tokenize } from "@/lib/text";
import { contentProjects, ecosystemRoutes as ECOSYSTEM_ROUTES, type EcosystemRoute } from "@/lib/content-config";

const MIN_SCORE = 0.2;
const RELATIVE_SCORE_RATIO = 0.2;
const MIN_QUERY_COVERAGE = 0.3;
const MAX_RESULTS = 4;
const MAX_TIMELINE_RESULTS = 2;
const MAX_SINGLE_PROJECT_RESULTS = 3;
const MAX_ECOSYSTEM_SUPPLEMENTS = 1;
const MAX_PORTFOLIO_RESULTS = 4;
const MAX_STACK_RESULTS = 6;
const MAX_FRONTEND_RESULTS = 7;
const MAX_LICENSE_RESULTS = 4;
const MAX_START_HERE_RESULTS = 10;
const FRONTEND_COMPONENT_QUERY = /前端|桌面端|桌面客户端|客户端|界面|webui|web ui|front[- ]?end|desktop|client|launcher|启动器/i;
const FRONTEND_TECH_QUERY = /技术|用什么|什么技术|框架|语言|栈|实现|写的|built|stack|tech|有没有|支持|提供/i;
const FRONTEND_FURTHER_PROJECTS = ["ha-ui", "ha-assets", "MatchCoreArena-MaintenanceView"];
const FRONTEND_STACK_PROJECTS = ["Armorial-WebUI", "MatchCoreArena-Client", "SamuelClient"];
const IDENTITY_QUERY = /独立开发者|独立开发|个人开发者|团队|你是谁|你(?:本人|自己)|作者身份|自我介绍|\babout you\b|\bwho are you\b|\bare you (?:an? )?(?:independent|solo)\b|\b(?:solo developer|team)\b/i;
const CONTACT_QUERY = /联系|联络|合作|外包|接单|招聘|邮箱|邮件|微信|qq|\bcontact\b|\bemail\b|\bhire\b|\bcollaborat|\bfreelance\b/i;
const LICENSE_QUERY = /开源|许可证|许可协议|授权|商用|版权|\blicen[cs]e\b|open[- ]?source|\bcommercial (?:use|license|licence)\b/i;
const MOBILE_APP_QUERY = /\bios\b|\bandroid\b|原生\s*(?:app|应用|移动|客户端)|native\s*(?:app|application)|app store|google play|移动端|手机\s*(?:app|应用|客户端)/i;
const AMBIGUOUS_QUERY = /^(?:它|他们|她们|这个|那个|其|另一个)|另一个比|这俩|那两个/i;
const START_HERE_QUERY = /where (?:should|do|can) i start|what should i start with|which projects? should i (?:start|look at)|start(?:ing)? point|getting started|入门|从哪(?:里)?(?:开始|看|入手)|先看什么|推荐.{0,8}(?:项目|作品)|起步/i;
const START_HERE_PROJECTS = [
  "Armorial-Core",
  "Armorial-WebUI",
  "MatchCoreArena-Server",
  "Avalon",
  "Cupbearer",
  "MatchCore-Portal",
  "Silo40",
];
const IDENTITY_DOCUMENTS = ["generated-samuelcheston.readme"];
const DESKTOP_CLIENT_PROJECTS = ["SamuelClient", "MatchCoreArena-Client", "MatchCoreArena-MaintenanceView"];
const LICENSE_PRIORITY = [
  "generated-armorial-core.license",
  "generated-bedwarsrel-mca.license",
  "generated-samuelcheston.license",
];
const STRUCTURAL_LOCATORS = new Set([
  "完整项目清单", "项目文档入口", "Complete project list", "Project documentation entry",
]);
const STACK_QUERY = /技术栈|技术选型|用什么(?:写|做|开发|实现|搭建|语言|框架)|用的(?:什么|哪些)(?:语言|框架|库|技术)|依赖|第三方(?:库|依赖)|框架|tech(?:nology)? stack|what (?:language|framework|stack|dependencies|libraries)|built (?:with|on)|written in|which (?:language|framework|library|dependencies)/i;
const STRONG_STACK_QUERY = /技术栈|技术选型|用什么(?:写|做|开发|实现|搭建)|tech(?:nology)? stack|built (?:with|on)|written in/i;

// Root references are English-first; Chinese headings survive only as the
// fallback for a document without an English canonical yet. Each lookup
// resolves the English heading first and keeps the Chinese one as backup.
const SECTION_ALIASES: Record<string, Array<[english: string, chinese: string]>> = {
  welcome: [
    ["Privacy and conversation history", "隐私与对话历史"],
  ],
  history: [
    ["Armorial rename timeline", "Armorial 品牌时间线"],
    ["Renamed projects", "其他名称沿革"],
  ],
  projects: [
    ["Project map", "作品总览"],
    ["Complete project list", "完整项目清单"],
    ["Project documentation entry", "项目文档入口"],
    ["Samuel's projects: per-project notes", "Samuel 的项目目录"],
  ],
  ecosystems: [
    ["What MatchCore is", "MatchCore 全景"],
    ["What MatchCore is", "MatchCore 生态全景"],
    ["Identity and skin chain", "Armorial 身份生态"],
    ["Identity and skin chain", "Minecraft 皮肤站"],
    ["Design system and front-end assembly", "设计系统与前端装配"],
    ["Minecraft authentication and migration", "Minecraft 认证与账号迁移"],
    ["Rusted Warfare and matchmaking chain", "MatchCoreArena 与 Rusted Warfare"],
    ["Deployment, contracts and release chain", "部署、制品与运维"],
    ["Portals, documentation and games", "门户、文档与模拟游戏"],
  ],
};

function sectionNames(documentId: string, locator: string): string[] {
  const alias = SECTION_ALIASES[documentId]?.find(([english, chinese]) => english === locator || chinese === locator);
  return alias ? [alias[0], alias[1]] : [locator];
}

function projectEntryName(locator: string): string {
  return locator.replace(/\s*[（(][^）)]*[）)]\s*$/, "").trim();
}

function projectEntryNames(locator: string): string[] {
  const legacy = locator.match(/[（(](?:原|formerly)\s*([^）)]+)[）)]/i)?.[1]?.trim();
  return legacy ? [projectEntryName(locator), legacy] : [projectEntryName(locator)];
}

export type RetrievalResult = {
  chunks: ReferenceChunk[];
};

export function contextualizeQuery(question: string, previousQuestion = ""): string {
  if (!previousQuestion) return question;
  const needsContext = /^(它|它们|这个|那个|其|这时候|那时候|什么时候|何时|呢\b|when\b|what about|tell me more)/i.test(question.trim());
  return needsContext ? `${previousQuestion}\n${question}` : question;
}

function isPortfolioQuery(query: string): boolean {
  return /(有哪些|有什么).{0,8}(作品|项目)|(作品|项目).{0,4}(有哪些|哪些)|作品集|项目列表|(?:全部|所有|完整).{0,4}(作品|项目)|列出.{0,12}(作品|项目)|portfolio|what (?:are your projects|projects do you have|work do you do)|which projects do you have|tell me about your work/i.test(query) ||
    /个人门户|这个门户|本门户|本站|这个网站|公开分享|做过(什么|哪些)|哪些主题|主题和内容|this (?:personal )?portal|this site|what topics|topics and projects|worth exploring|what have you (?:built|made|done)/i.test(query);
}

function isSiteInfoQuery(query: string): boolean {
  return /隐私|对话(历史|记录|数据)|聊天(历史|记录)|历史(保存|存储|记录)|保存在哪|存在哪|清空对话|导出对话|api ?密钥|密钥.{0,6}(保存|存储)|浏览器(历史|存储|本地)|privacy|conversation (?:history|data)|browser (?:history|storage)|api key/i.test(query);
}

function isNavigationQuery(query: string): boolean {
  return /文档入口|资料入口|文档导航|资料导航|仓库地址|从哪里(看|找|进入)|哪里可以看|docs? (?:index|entry)|where (?:can i|do i) find|repositories/i.test(query);
}

function isStructuralChunk(chunk: ReferenceChunk): boolean {
  return chunk.documentId === "projects" && STRUCTURAL_LOCATORS.has(chunk.locator);
}

function isSiteInfoChunk(chunk: ReferenceChunk): boolean {
  return chunk.documentId === "welcome";
}

function ecosystemRoute(query: string): EcosystemRoute | undefined {
  return ECOSYSTEM_ROUTES.find((route) => route.pattern.test(query));
}

function isStackQuery(query: string): boolean {
  return STACK_QUERY.test(query);
}

function isStackChunk(chunk: ReferenceChunk): boolean {
  return /^generated-.+\.stack$/.test(chunk.documentId);
}

function isStackEvidenceChunk(chunk: ReferenceChunk): boolean {
  return isStackChunk(chunk) && /\(from [^)]+\)/.test(chunk.content);
}

// Stack shards hold one section per manifest file, including nested helper
// modules (for example a launcher's tools/e2e-handoff-sender/go.mod). When a
// generic question takes one chunk per project, the project's own root
// manifest is the primary evidence; a nested helper must not represent the
// project just because its section is shorter and ranks higher.
const STACK_MANIFEST_ORDER = [
  "package.json", "go.mod", "Cargo.toml", "pyproject.toml", "composer.json", "requirements.txt",
  "pom.xml", "build.gradle", "build.gradle.kts", "CMakeLists.txt", "Makefile", "Dockerfile", "Containerfile",
];

function stackManifestBase(chunk: ReferenceChunk): string {
  return chunk.locator.split("/").pop()?.toLowerCase() || "";
}

function stackManifestDepth(chunk: ReferenceChunk): number {
  return chunk.locator.split("/").filter(Boolean).length - 1;
}

function stackManifestRank(chunk: ReferenceChunk): number {
  const index = STACK_MANIFEST_ORDER.findIndex((candidate) => candidate.toLowerCase() === stackManifestBase(chunk));
  return index === -1 ? STACK_MANIFEST_ORDER.length : index;
}

// A root manifest can be a stub (a Wails launcher's root package.json often
// declares nothing) while go.mod carries the runtime, language and framework.
// Rank by how much the section actually declares, then prefer the shallower
// manifest, then the conventional manifest order.
function stackManifestInformation(chunk: ReferenceChunk): number {
  return chunk.content.split("\n").filter((line) =>
    /^\s*-\s*(?:Runtime|Language|Frameworks|Key dependencies|Build tooling):/i.test(line) &&
    !/not declared/i.test(line)).length;
}

// Stable sort: equal information, depth and manifest kind keep relevance order.
function primaryStackChunk(chunks: ReferenceChunk[]): ReferenceChunk | undefined {
  return [...chunks].sort((left, right) =>
    stackManifestInformation(right) - stackManifestInformation(left) ||
    stackManifestDepth(left) - stackManifestDepth(right) ||
    stackManifestRank(left) - stackManifestRank(right))[0];
}

function licenseFamily(chunk: ReferenceChunk): string {
  const text = chunk.content;
  if (/GNU AFFERO GENERAL PUBLIC LICENSE/i.test(text)) return "AGPL";
  if (/GNU (?:LESSER |LIBRARY )?GENERAL PUBLIC LICENSE/i.test(text)) return "GPL";
  if (/\bMIT License\b/i.test(text)) return "MIT";
  if (/\bApache License\b/i.test(text)) return "Apache";
  if (/\bMozilla Public License\b/i.test(text)) return "MPL";
  if (/\bBSD\b/i.test(text)) return "BSD";
  return "";
}

// One chunk per license family gives the model evidence that licenses differ
// per repository, without injecting the full text of every LICENSE file.
// Main ecosystem repositories are sampled before archives so the answer can
// cite a representative mix instead of only an archived skeleton.
function licenseEvidence(corpus: ReferenceChunk[], limit: number): ReferenceChunk[] {
  const byDocument = new Map<string, ReferenceChunk[]>();
  for (const chunk of corpus) {
    if (!/^generated-.+\.license$/.test(chunk.documentId)) continue;
    const chunks = byDocument.get(chunk.documentId) || [];
    chunks.push(chunk);
    byDocument.set(chunk.documentId, chunks);
  }
  const orderedDocuments = [
    ...LICENSE_PRIORITY.filter((documentId) => byDocument.has(documentId)),
    ...[...byDocument.keys()].filter((documentId) => !LICENSE_PRIORITY.includes(documentId)),
  ];
  const byFamily = new Map<string, ReferenceChunk>();
  for (const documentId of orderedDocuments) {
    // The title and source chunks carry no license name; the header follows.
    // Later chunks can quote another license, so stop at the first family hit.
    const chunk = byDocument.get(documentId)?.find((candidate) => licenseFamily(candidate));
    if (!chunk) continue;
    const family = licenseFamily(chunk);
    if (byFamily.has(family)) continue;
    byFamily.set(family, chunk);
    if (byFamily.size >= limit) break;
  }
  return [...byFamily.values()];
}

function fromProjectsEntry(corpus: ReferenceChunk[], name: string): ReferenceChunk | undefined {
  const target = name.toLowerCase();
  return corpus.find((chunk) =>
    chunk.documentId === "projects" && projectEntryName(chunk.locator).toLowerCase() === target);
}

function projectDocumentationEntry(corpus: ReferenceChunk[]): ReferenceChunk | undefined {
  return corpus.find((chunk) =>
    chunk.documentId === "projects"
    && chunk.locator === "Project documentation entry"
    && /https:\/\/github\.com\//.test(chunk.content));
}

function slugFor(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function stackDocumentId(projectName: string): string {
  return `generated-${slugFor(projectName)}.stack`;
}

export function namedProjects(query: string): string[] {
  return contentProjects
    .filter(({ name, aliases }) => [name, ...aliases].some((candidate) => {
      const escaped = candidate.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, "i").test(query);
    }))
    .map(({ name }) => name);
}

function historySections(query: string): string[] {
  if (!/改名|更名|何时|什么时候|历史|rename|rebrand|when/i.test(query)) return [];
  if (/hrpauth|armorial/i.test(query)) return ["Armorial rename timeline"];
  if (/ha-contract|ha-services|hrpauth-spigot|rw-hps|samuelportal/i.test(query)) return ["Renamed projects"];
  return [];
}

function projectDetails(query: string, corpus: ReferenceChunk[]): ReferenceChunk[] {
  return corpus.filter(({ documentId, locator }) => {
    if (documentId !== "project-further") return false;
    if (locator === "Samuel 项目进一步参考" || locator === "Samuel's projects: further reference") return false;
    return projectEntryNames(locator).some((name) => {
      const projectName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return new RegExp(`(^|[^a-z0-9])${projectName}([^a-z0-9]|$)`, "i").test(query);
    });
  });
}

function queryCoverage(query: string, chunk: ReferenceChunk): number {
  const queryTokens = [...new Set(tokenize(query))];
  if (queryTokens.length === 0) return 0;
  const matched = queryTokens.filter((token) => chunk.tokens.includes(token)).length;
  return matched / queryTokens.length;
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

export function retrieveFocusedReference(query: string, corpus: ReferenceChunk[]): ReferenceChunk | undefined {
  if (isPortalHealthQuery(query)) {
    return corpus.find((chunk) => chunk.documentId === "portal" && chunk.locator === "Health endpoint response");
  }
  if (isSpoilerFreeSiloEndingQuery(query)) {
    return corpus.find((chunk) => chunk.documentId === "project-further" && chunk.locator === "Ending count and acceptance coverage");
  }
}

type GapVariant = "contact" | "license" | "mobile" | "clarify" | "identity";

type RetrievalIntent =
  | { kind: "siteInfo" }
  | { kind: "timeline"; sections: string[] }
  | { kind: "stack"; projects: string[] }
  | { kind: "singleProject" }
  | { kind: "frontend" }
  | { kind: "route"; route: EcosystemRoute }
  | { kind: "details" }
  | { kind: "startHere" }
  | { kind: "portfolio"; listRequested: boolean }
  | { kind: "navigation" }
  | { kind: "gap"; variant: GapVariant }
  | { kind: "default" };

// Each question-type signal is judged only by the question text and the corpus.
// They no longer negate one another: the single ordered table in `resolveIntent`
// decides which one wins, so adding or reordering a rule cannot silently change
// the others.
function detectSignals(query: string, corpus: ReferenceChunk[]) {
  return {
    siteInfo: isSiteInfoQuery(query),
    timelineSections: historySections(query),
    details: projectDetails(query, corpus),
    stackProjects: namedProjects(query),
    route: ecosystemRoute(query),
    conceptQuery: /生态|组合|配合|怎么|如何|哪些|哪个|make up|fit together|work with/i.test(query),
    frontendQuery: FRONTEND_COMPONENT_QUERY.test(query) && FRONTEND_TECH_QUERY.test(query),
    stackQuery: isStackQuery(query),
    strongStackQuery: STRONG_STACK_QUERY.test(query),
    startHereQuery: START_HERE_QUERY.test(query),
    portfolioQuery: isPortfolioQuery(query),
    listRequested: /全部|完整|所有|清单|列出|\bevery\b|\ball\b|full list/i.test(query),
    navigationQuery: isNavigationQuery(query),
    contactQuery: CONTACT_QUERY.test(query),
    identityQuery: IDENTITY_QUERY.test(query),
    licenseQuery: LICENSE_QUERY.test(query),
    mobileQuery: MOBILE_APP_QUERY.test(query),
    ambiguousQuery: AMBIGUOUS_QUERY.test(query.trim()),
  };
}

function resolveIntent(signals: ReturnType<typeof detectSignals>): RetrievalIntent {
  const { details, stackProjects, route } = signals;
  if (signals.siteInfo) return { kind: "siteInfo" };
  if (signals.timelineSections.length > 0) return { kind: "timeline", sections: signals.timelineSections };
  // Component-position words make this a front-end/desktop question even when
  // it also matches the generic stack pattern. No project is named, so it stays
  // out of the named-stack path and uses the design/front-end evidence instead.
  if (signals.frontendQuery && details.length === 0 && stackProjects.length === 0) return { kind: "frontend" };
  if (signals.strongStackQuery || (stackProjects.length > 0 && signals.stackQuery)) return { kind: "stack", projects: stackProjects };
  if (details.length === 1 && !signals.conceptQuery) return { kind: "singleProject" };
  if (route) return { kind: "route", route };
  if (details.length > 0) return { kind: "details" };
  if (signals.startHereQuery) return { kind: "startHere" };
  if (signals.portfolioQuery) return { kind: "portfolio", listRequested: signals.listRequested };
  if (signals.navigationQuery) return { kind: "navigation" };
  // Identity, contact, licensing, platform and pronoun-only questions name no
  // project, so their Chinese wording cannot reach the token-coverage gate. Pin
  // the exact local evidence as a floor — but unlike before it no longer locks
  // out the ranked chunks that share the remaining budget.
  if (signals.contactQuery) return { kind: "gap", variant: "contact" };
  if (signals.licenseQuery) return { kind: "gap", variant: "license" };
  if (signals.mobileQuery) return { kind: "gap", variant: "mobile" };
  if (signals.ambiguousQuery && stackProjects.length === 0) return { kind: "gap", variant: "clarify" };
  if (signals.identityQuery) return { kind: "gap", variant: "identity" };
  return { kind: "default" };
}

export function retrieveReferences(query: string, corpus: ReferenceChunk[]): RetrievalResult {
  if (corpus.length === 0) return { chunks: [] };
  const focusedEvidence = retrieveFocusedReference(query, corpus);
  if (focusedEvidence) return { chunks: [focusedEvidence] };

  // Directory-style structural blocks are navigation only. They are kept out
  // of the ranking pool and added back solely when the question asks for them.
  const answerCorpus = corpus.filter((chunk) => !isStructuralChunk(chunk) && !isSiteInfoChunk(chunk));

  const signals = detectSignals(query, corpus);
  const intent = resolveIntent(signals);
  const { details, stackProjects } = signals;

  const expandedQuery = [
    query,
    ...(intent.kind === "route"
      ? [...sectionNames("ecosystems", intent.route.section), ...(intent.route.projects || [])]
      : []),
    ...(intent.kind === "timeline" ? intent.sections : []),
  ].filter(Boolean).join(" ");

  const selected: ReferenceChunk[] = [];
  const seen = new Set<string>();
  const add = (chunk?: ReferenceChunk) => {
    if (!chunk || seen.has(chunk.id)) return;
    seen.add(chunk.id);
    selected.push(chunk);
  };
  const fromDocument = (documentId: string, locator: string) => {
    for (const section of sectionNames(documentId, locator)) {
      const found = corpus.find((chunk) => chunk.documentId === documentId && chunk.locator === section);
      if (found) return found;
    }
    return undefined;
  };
  const fromProjectDocument = (displayName: string) => {
    const target = projectEntryName(displayName).toLowerCase();
    return corpus.find((chunk) =>
      chunk.documentId === "project-further" && projectEntryName(chunk.locator).toLowerCase() === target);
  };

  let limit = MAX_RESULTS;
  switch (intent.kind) {
    case "siteInfo":
      // Privacy answers must come from the gated welcome chunk alone.
      add(fromDocument("welcome", "隐私与对话历史") || corpus.find(isSiteInfoChunk));
      limit = 1;
      break;
    case "timeline":
      for (const section of intent.sections) add(fromDocument("history", section));
      limit = MAX_TIMELINE_RESULTS;
      break;
    case "stack":
      for (const project of stackProjects) {
        const documentId = stackDocumentId(project);
        const chunks = corpus.filter((candidate) => candidate.documentId === documentId);
        const evidence = chunks.filter(isStackEvidenceChunk);
        for (const chunk of evidence.length > 0 ? evidence : chunks) add(chunk);
      }
      limit = stackProjects.length > 0 ? MAX_STACK_RESULTS : MAX_RESULTS;
      break;
    case "singleProject":
      add(details[0]);
      limit = MAX_SINGLE_PROJECT_RESULTS;
      break;
    case "frontend":
      add(fromDocument("ecosystems", "设计系统与前端装配"));
      for (const project of FRONTEND_FURTHER_PROJECTS) add(fromProjectDocument(project));
      for (const project of FRONTEND_STACK_PROJECTS) {
        const documentId = stackDocumentId(project);
        const stackChunks = corpus.filter((candidate) => candidate.documentId === documentId);
        const evidence = stackChunks.filter(isStackEvidenceChunk);
        add((evidence.length > 0 ? primaryStackChunk(evidence) : undefined) ?? stackChunks[0]);
      }
      limit = MAX_FRONTEND_RESULTS;
      break;
    case "gap": {
      if (intent.variant === "contact") {
        for (const documentId of IDENTITY_DOCUMENTS) {
          add(corpus.find((chunk) => chunk.documentId === documentId));
        }
        add(fromProjectsEntry(corpus, "SamuelCheston"));
        add(projectDocumentationEntry(corpus));
      } else if (intent.variant === "identity") {
        for (const documentId of IDENTITY_DOCUMENTS) {
          add(corpus.find((chunk) => chunk.documentId === documentId));
        }
        add(fromProjectsEntry(corpus, "SamuelCheston"));
      } else if (intent.variant === "license") {
        for (const chunk of licenseEvidence(corpus, MAX_LICENSE_RESULTS)) add(chunk);
        add(fromProjectsEntry(corpus, "SamuelCheston"));
        add(projectDocumentationEntry(corpus));
        add(fromDocument("portal", "What it shares"));
        add(fromDocument("projects", "Project map"));
        add(fromDocument("projects", "Complete project list"));
      } else if (intent.variant === "mobile") {
        for (const project of DESKTOP_CLIENT_PROJECTS) add(fromProjectsEntry(corpus, project));
        add(fromDocument("projects", "Project map"));
      } else {
        add(fromDocument("projects", "Project map"));
        add(fromDocument("projects", "Complete project list"));
      }
      // The pinned evidence is a floor, not a ceiling: token-ranked chunks may
      // still share the remaining budget.
      limit = Math.max(selected.length, MAX_RESULTS);
      break;
    }
    case "details":
      for (const chunk of details) add(chunk);
      limit = MAX_SINGLE_PROJECT_RESULTS;
      break;
    case "route":
      add(fromDocument("ecosystems", intent.route.section));
      for (const project of intent.route.required || []) add(fromProjectDocument(project));
      limit = (intent.route.required?.length || 0) + 1 + MAX_ECOSYSTEM_SUPPLEMENTS;
      break;
    case "portfolio":
      add(fromDocument("projects", "作品总览"));
      add(fromDocument("projects", "Samuel 的项目目录"));
      add(fromDocument("ecosystems", "MatchCore 生态全景"));
      if (intent.listRequested) add(fromDocument("projects", "完整项目清单"));
      limit = intent.listRequested ? MAX_PORTFOLIO_RESULTS : MAX_PORTFOLIO_RESULTS - 1;
      break;
    case "startHere":
      add(fromDocument("projects", "Project map"));
      add(fromDocument("ecosystems", "What MatchCore is"));
      for (const project of START_HERE_PROJECTS) add(fromProjectsEntry(corpus, project) || fromProjectDocument(project));
      add(fromDocument("ecosystems", "Silo40 versus MartialArtSchool"));
      limit = MAX_START_HERE_RESULTS;
      break;
    case "navigation":
      add(fromDocument("projects", "项目文档入口"));
      limit = 1;
      break;
    case "default":
      break;
  }

  const ranked = rankChunks(expandedQuery, answerCorpus);
  const namedStackIds = new Set(stackProjects.map(stackDocumentId));
  const isNamedStackChunk = (chunk: ReferenceChunk) => isStackEvidenceChunk(chunk) && namedStackIds.has(chunk.documentId);

  if (intent.kind === "stack" && stackProjects.length === 0) {
    // Generic "what stack do these projects use" questions name no project.
    // Stack shards are structural evidence, so take one per project across the
    // corpus instead of rejecting the result through token coverage. Within a
    // project, prefer the root manifest so a nested helper module does not
    // stand in for the project's own stack.
    const byProject = new Map<string, ReferenceChunk[]>();
    const projectOrder: string[] = [];
    // Relevance decides which projects enter the answer and in what order, but
    // every manifest of those projects is a candidate. Ranking can drop a root
    // go.mod whose words do not match a front-end/desktop question, which would
    // otherwise hide Wails/Go evidence behind a stub package.json.
    for (const chunk of ranked.filter(isStackEvidenceChunk)) {
      if (!projectOrder.includes(chunk.documentId)) projectOrder.push(chunk.documentId);
    }
    for (const chunk of corpus.filter(isStackEvidenceChunk)) {
      const known = byProject.get(chunk.documentId);
      if (known) known.push(chunk);
      else byProject.set(chunk.documentId, [chunk]);
    }
    const primary = projectOrder
      .slice(0, limit)
      .map((documentId) => primaryStackChunk(byProject.get(documentId) || []))
      .filter((chunk): chunk is ReferenceChunk => Boolean(chunk));
    if (primary.length === 0 && selected.length === 0) return { chunks: [] };
    for (const chunk of primary) add(chunk);
    // Unlike before, the generic-stack result no longer returns on its own: the
    // token ranking may still add non-stack context within the remaining budget.
  } else if (selected.length === 0 &&
    (ranked.length === 0 || queryCoverage(query, ranked[0]) < MIN_QUERY_COVERAGE)) {
    // Nothing was pinned and the best token match barely overlaps the question:
    // treat it as "no material" instead of guessing.
    return { chunks: [] };
  }

  if (stackProjects.length > 0 && intent.kind !== "siteInfo" && intent.kind !== "timeline") {
    // Only the named projects' stack shards may fill the stack budget, and one
    // slot per named project stays for its role/location chunk (the stack
    // budget keeps at least one slot).
    const reservedRole = [...new Set(stackProjects
      .map((project) => fromProjectDocument(project))
      .filter((chunk): chunk is ReferenceChunk => Boolean(chunk)))];
    const roleSlots = Math.min(reservedRole.length, Math.max(limit - 1, 0));
    const stackSlots = Math.max(limit - roleSlots, 1);
    let stackCount = selected.filter(isNamedStackChunk).length;
    for (const chunk of ranked) {
      if (stackCount >= stackSlots) break;
      if (!isNamedStackChunk(chunk) || seen.has(chunk.id)) continue;
      add(chunk);
      stackCount += 1;
    }
    for (const chunk of reservedRole.slice(0, roleSlots)) add(chunk);
    for (const chunk of ranked) {
      if (selected.length >= limit) break;
      if (isStackChunk(chunk) && !isNamedStackChunk(chunk)) continue;
      add(chunk);
    }
    return { chunks: selected };
  }

  const pinnedStackDocuments = new Set(selected.filter(isStackChunk).map((chunk) => chunk.documentId));
  for (const chunk of ranked) {
    if (selected.length >= limit) break;
    // A project already represented by its primary stack shard needs no second
    // shard; a second one would crowd out the non-stack context instead.
    if (intent.kind === "stack" && isStackChunk(chunk) && pinnedStackDocuments.has(chunk.documentId)) continue;
    add(chunk);
  }
  // A front-end/desktop question can be translated into a component-only query
  // ("frontend interface ui web desktop client") that no longer trips the
  // front-end intent. If ranking then surfaces a stub package.json, swap in the
  // project's informative manifest so Wails/Go evidence is not lost.
  if (FRONTEND_COMPONENT_QUERY.test(query)) {
    const primaryByDocument = new Map<string, ReferenceChunk>();
    for (const project of FRONTEND_STACK_PROJECTS) {
      const documentId = stackDocumentId(project);
      const evidence = corpus.filter((candidate) => candidate.documentId === documentId && isStackEvidenceChunk(candidate));
      const primary = evidence.length > 0 ? primaryStackChunk(evidence) : undefined;
      if (primary) primaryByDocument.set(documentId, primary);
    }
    if (primaryByDocument.size > 0) {
      const normalized: ReferenceChunk[] = [];
      const normalizedIds = new Set<string>();
      for (const chunk of selected) {
        const replacement = primaryByDocument.get(chunk.documentId) ?? chunk;
        if (normalizedIds.has(replacement.id)) continue;
        normalizedIds.add(replacement.id);
        normalized.push(replacement);
      }
      return { chunks: normalized };
    }
  }
  return { chunks: selected };
}
