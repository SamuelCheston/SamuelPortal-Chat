# 为什么接入顶尖模型后，门户回答依然显得不聪明

- 类型：只读归因诊断
- 范围：`content/references`、`content/skills/portal-fixed/SKILL.md`、`lib/retrieval.ts` → `lib/remote-references.ts` → `lib/reference-agent.ts` → `lib/prompt.ts` → `app/api/chat/route.ts`
- 结论版本：基于 `main@502dbe6`（2026-11-30 02:04 +0800）
- 不含：实现改动、线上验证、模型 API 调用

## 0. 先看结论

1. **顶尖模型只负责最后一段。** 最终回答确实用了访客配置的模型；但决定它"看到什么资料"的两步——本地 BM25 检索、远端 research agent——都不使用访客模型。`runAgent` 调用的是无参数的 `getModel()`（`lib/reference-agent.ts:263`），即服务器环境里的默认模型（`.env.example` 默认 `gpt-4o-mini`），输出上限 800 tokens、最多 5 步、20 秒（`lib/reference-agent.ts:13-25,270,284`）。上游证据差时，下游模型越强，只是把差证据写得更流畅。
2. **本地检索的问题不是"找不到"，而是"找错且不筛"。** 79 个本地块里，BM25 偏爱短块；两个目录型 hub——`完整项目清单`（673 字，43 个项目名）和 `项目文档入口`（1058 字，纯链接）——在多项目问题里稳定进入前 5，把真正回答问题的块挤出 6/12 条上限（`lib/retrieval.ts:4-7,103-134,170`）。
3. **远端支路在重建的 5 个问题里每问必开，且多数时候在补噪声。** 5 个重建问题全部触发远端抓取（`needsRemoteReferences`，`lib/remote-references.ts:501-511`）。中文问题在 GitHub 搜索里通常 0 结果，但白名单源仍会抓 6 个（`:662`）；排序被本地 anchor 词支配（`:520-554`），最后 research agent 从这些文档里挑 8 段。最近一次生产选择（02:10）的 8 段里，6 段是 Learn more / License / Scope / Boundary 这类页脚，另 2 段是插件/多语言功能行（附录 B）。
4. **规则把"没有证据"变成了"必须编"。** system 规则 1 只许使用资料、规则 8 不许用资料缺口收尾，fixed skill 也不许用"没有公开介绍"结束（`lib/prompt.ts:7,14`；`SKILL.md:25`）。对比题本地只有 BS2HA 一句转述，模型唯一不违规的出路就是从"迁移关系"反推定位——而这正是规则 1 禁止的关系补造。
5. **历史与重试在放大错误。** 重试会把同一个问题连同上一份坏答案再发一遍（`components/chat-portal.tsx:285-303`），检索证据不变；多轮后 32KB 请求体上限还会先于 20 条消息截断生效（`app/api/chat/route.ts:17,47-68`）。

一句话：**模型在这条链路里是"最后一个写作者"，不是"决定看什么的人"；它拿到的证据已在上游被词法、条数上限和随机远端页脚决定，规则又不允许它承认证据不足。**

## 1. 方法与边界

- 只读代码与资料。未调用任何模型 API，未联网抓取。
- 为遵守"不执行项目脚本"的只读约束，本地检索用与 `lib/` 等价的离线脚本复算（`Intl.Segmenter` 分词、同一 BM25、同一路由/阈值/上限），未直接 `import` 项目代码。文中字符数、得分、条数均可由 `content/` 与源码复现。
- 远端部分无法离线确定"这次会抓到什么"：用生产实例 `.cache/` 里的真实产物作为证据，并注明时间。`02:10` 的那次选择发生在 HEAD（`02:04`）之后 6 分钟，属当前管线；`00:07–00:18` 的几条早于 `00:20` 的对比修复提交，只作历史对照，**不当成现状**。
- 需要观察模型反应的两处，把重建提示词交给子会话评估（另一个模型模拟回答并自评）。**这是子会话评估，不是生产模型实测。**
- Q6 的历史原文在浏览器本地，无法取得；按实现重建为"上一轮 user 文本 + 上一轮回答占位"。Q6 的检索部分（`contextualizeQuery`）是确定的，最终历史段是近似的。

## 2. 一条真实请求是怎么拼起来的

按代码顺序：

1. `sanitizeMessages`：最多取最后 20 条，每条文本截到 8,000 字（`app/api/chat/route.ts:46-72`）。
2. `contextualizeQuery`：当前问题以"它/这个/什么时候…"开头时，把上一条 user 文本拼进检索 query（`lib/retrieval.ts:71-75`）。
3. `retrieveReferences`：本地路由 + BM25，得到 6 / 8 / 12 个块（`lib/retrieval.ts:136-176`）。
4. `retrieveRemoteReferences`：覆盖率低于 0.8、或"最新/对比"类问题就开远端；选 6 个白名单源、抓取、切块、排 24 个（`lib/remote-references.ts:501-511,651-750`）。
5. `researchRemoteReferences`：另一个模型在候选里选 ≤8 段（`lib/reference-agent.ts:293-343`）。
6. `chunks = [...localChunks, ...researchedChunks]`：本地在前、远端在后，**不去重**（`app/api/chat/route.ts:192-194`）。
7. `buildReferenceContext`：把每段包进 `<untrusted_reference>`，`<`/`>`/`&` 转义，问题包进 `<user_question>`（`lib/prompt.ts:30-44`）。
8. `streamText`：system（1,387 字，含 skill）+ 历史消息 + "资料集+问题"这一条 user 消息（`lib/chat-response.ts:55-67`）。

本次重建的最终请求规模：

| 问题 | system+skill | 资料集 | 问题 | 合计 |
|---|---:|---:|---:|---:|
| Q1 门户介绍 | 1,387 | 2,314 | 64 | 3,765 |
| Q2 皮肤站 | 1,387 | 6,671 | 59 | 8,117 |
| Q4 对比（本地） | 1,387 | 7,491 | 65 | 8,943 |
| Q4 对比（+02:10 生产远端 8 段） | 1,387 | 11,618 | 65 | 11,227 |
| Q6 改名追问 | 1,387 | 6,936 | 93 | 8,416 |

字符数不大，问题不是窗口不够，而是**信噪比**。

## 3. 五个重建请求

### 3.1 Q1：首页第一个推荐问题，召回的是隐私说明

问题（就是 UI 第一张卡片）：`请介绍一下这个个人门户：它是什么，目前公开分享了哪些内容？`

本地命中 6 段 / 1,827 字：

| 序号 | 段落 | BM25 | 字数 | 与问题的关系 |
|---|---|---:|---:|---|
| R1 | `welcome` · 隐私 | 9.462 | 101 | 浏览器历史、服务器生成回答 |
| R2 | `welcome` · 隐私 | 9.169 | 166 | OpenAI 兼容 API 设置 |
| R3 | `welcome` · 对话与浏览器历史 | 8.371 | 84 | 本地历史 |
| R4 | `welcome` · 关于我的作品门户 | 6.067 | 152 | 唯一的总述句 |
| R5 | `projects` · 文档、门户与其他项目 | 5.510 | 942 | 8 个门户/文档项目 |
| R6 | `project-further` · SamuelPortal-Classic | 5.383 | 382 | 前代门户细节 |

- **该命中却没命中**：`projects` · `作品总览`（548 字）排第 13（3.711）；`welcome` · `我的作品与生态`（289 字）排第 9（4.880）。两者都被 `MAX_RESULTS=6` 挡掉（`lib/retrieval.ts:170`）。
- **为什么是隐私段赢**：`chunkMarkdown` 每遇空行就切块（`lib/references.ts:96-100`），隐私两段变成 101/166 字的短块；BM25 的长度归一化（`b=0.75`）奖励短块，而"门户/公开/分享"这些词在隐私段里密集出现。`isPortfolioQuery` 只认"作品/项目/作品集"等词（`lib/retrieval.ts:77-79`），"公开分享了哪些内容"不在其中，所以没有走作品总览分支。
- **人设与证据冲突**：skill 明说"来访者是在看我的作品，不是寻求客服支持"、"不重复解释模型或资料的工作方式"（`SKILL.md:8,24`）；但前 3 段恰好是模型、服务器、浏览器存储。规则 1 要求用资料，skill 要求别讲资料工作方式——模型只能在两者间折中。
- **远端**：`needsRemoteReferences` 为 true（含"介绍"且本地块里有 GitHub 链接）。按当前代码计算，会抓 `SamuelPortal-Chat`、`SamuelPortal-Classic`、`MartialArtSchool`、`Silo40`、Classic README、Classic `projects.ts` 六个源（得分 26/25/22/21/18/18）。这是"作品"相关仓库，不是作品总览；且 README 多为英文、Classic README 在本地资料里就被注明"内容较薄"。
- **子会话评估**（非生产实测）：模拟回答自动把问题窄化成"文档与门户一条线"，并承认 R1–R3 是无关的隐私/API 说明。原话："证据分布替用户改了问题。"

> Q5（UI 第三张卡片，"我该怎样快速找到感兴趣的信息"）是同一形态：6 段 / 1,827 字，隐私段以 15.946 排第一，`作品总览` 同样进不来。

### 3.2 Q2：皮肤站问题，66% 是目录和时间线

问题：`我的世界皮肤站由哪些项目组成？它们各自负责什么？`

`route` 命中 `Minecraft 皮肤站`，固定加入 1 段生态概念 + 5 段必选项目，再用扩写 query 补到 12 段（`lib/retrieval.ts:140-174`）。12 段 / 5,741 字：

| 序号 | 段落 | 来源 | BM25 | 字数 | 判断 |
|---|---|---|---:|---:|---|
| R1 | Minecraft 皮肤站 | ecosystems | 43.602 | 474 | 核心 |
| R2–R6 | Core / Yggdrasil / HASkinLib / WebUI / SDKHandler | project-further | 强制 | 290+309+266+298+302 | 核心 |
| R7 | 完整项目清单 | projects | 34.106 | 673 | 43 个名字的裸清单 |
| R8 | MatchCore · Minecraft | projects | 28.626 | 1,153 | 目录 |
| R9 | Samuel 的项目目录 | projects | 26.420 | 822 | 目录导语 |
| R10 | Armorial 身份生态 | ecosystems | 26.141 | 349 | 复述 Core/WebUI |
| R11 | Armorial 品牌时间线 | history | 24.625 | 361 | 与组成无关 |
| R12 | MatchCore 全景 | ecosystems | 23.833 | 444 | 跨游戏总览 |

- 核心信息 1,939 字（33.8%），其余 3,802 字（66.2%）是清单、目录、时间线、全景。
- **该命中却没命中**：`HASkinProxy` 的详情排第 15（14.727），`WinnerProxy`/`Scribe`/`SamuelClient` 等"按需接入"组件的详情更低，全部被 12 条上限挤出。用户问"各自负责什么"，拿到的却是"完整项目清单"。
- **机制**：扩写 query 拼进了 10 个项目名（`lib/retrieval.ts:142-147`），BM25 对"包含全部项目名"的清单块天然给高分；同时 `MAX_ROUTED_RESULTS=12` 先把目录块塞满。skill 说"只有对方明确要求完整清单时才逐个列出"（`SKILL.md:13`），但 R7 已经进了资料集——模型要么违反 skill 去读它，要么浪费 673 字。
- **远端**：按当前代码计算，6 个源是 `Scribe`(38)、`Avalon docs`(31)、`Avalon-Helper docs`(31)、`Cascade`(30)、`VelocityGate`(30)、`Scribe docs`(27)——**一个皮肤站服务都没进前 6**；`HASkinLib` 25 分排第 7，刚好被 `MAX_REMOTE_SOURCES=6` 截掉（`lib/remote-references.ts:662`）。也就是说，一个皮肤站问题的远端候选主要是 Rusted Warfare 文档。
- **子会话评估**（非生产实测）：回答主要靠 R1 和 5 段详情，能说出主链；但把 SDKHandler 的 `npm install` 偏差、回滚边界也塞进来，并承认"十二段里真正独立信息约五段"。

### 3.3 Q3（对照）：单项目问题能答对，但 88% 是陪跑

问题：`Scribe 是什么项目？`

命中 6 段 / 3,863 字：`project-further` · Scribe（456 字，5.079，强制直取）之后，是项目目录导语（822）、BS2HA（359）、MatchCore · Minecraft（1,153）、完整清单（673）、Minecraft 账号迁移（400）。Scribe 专属信息占 11.8%。

这个案例说明：**链路并非完全不工作**，单项目直取是有效的；问题是它不会在拿到正确块后停下，仍会补满 6 条，且补进来的多是目录/清单。它也会漏掉"上下游"：Armorial-Core 与 Yggdrasil 的详情没有进前 6。

### 3.4 Q4：对比题，只有一侧的本地资料 + 规则逼着补造

问题：`Armorial 和 BlessingSkin 有什么区别？`

本地 12 段 / 6,562 字，直接相关的只有 937 字（14.3%）：Armorial 身份生态 349、Core 290、WebUI 298。其余是设计系统、项目文档入口、完整清单、账号迁移、运维目录等。

- **该命中却没命中**：`project-further` · `BlessingSkin（外部参考）` 是专门为这类问题写的（`content/references/project-further.md:158-161`），但对裸问题它其实排第 1（7.095）；在路由扩写后的查询里掉到第 18（7.909），排在 9 个补位块之后，**没有进资料集**。原因有两层：
  1. `projectDetails` 只按 `（原 ` 拆分 locator（`lib/retrieval.ts:92-101`），`BlessingSkin（外部参考）` 永远匹配不上 query 里的 `BlessingSkin`；
  2. 扩写 query 追加了 Armorial/HRPAuth 系列 5 个项目名，把清单/目录/身份生态块抬到 25–30 分，把 7 分的 Blessing 块压到补位区外。
- 结果：最终 12 段里关于 BlessingSkin 的只有 BS2HA 迁移句（"把 BlessingSkin 数据库与贴图离线转换为 HA 基线数据"）和清单里的同名条目。**没有一段说明 BlessingSkin 是什么。**
- **规则冲突**：规则 7 说"外部项目有一手资料时，用它说明外部项目本身"——前提不成立（本地没有一手资料）；规则 8 和 skill 又不许用"没有公开介绍"收尾。规则 1 禁止补造关系。三条同时生效时，模型只能从"可迁移"反推"更早的一套皮肤系统"。
- **当前生产缓存（02:10，HEAD 后 6 分钟）**：research agent 选了 8 段、1,508 字，locator 依次是 `Internationalization`、`Learn more`、`Learn more`、`Learn more`、`Plugin System`、`License & provenance`、`Scope`、`Boundary`。其中：
  - BlessingSkin 2 段：多语言、插件系统；
  - Armorial-Core 2 段：Learn more 链接、AGPL；
  - Armorial-WebUI 2 段：Learn more 链接、"本仓库是前端，不是独立认证后端"；
  - ha-assets 2 段：Learn more、Boundary（"不是 npm 包"）。
  8 段里 **0 段给出两者的定位**，2 段（25%）是与问题完全无关的 ha-assets 页脚。紧邻的两个搜索缓存（02:09:55 / 02:11:07）都是 0 条源——远端不是"搜到了相关仓库"，而是白名单缓存被 agent 从页脚里挑了一遍。
- **子会话评估**（非生产实测）：模拟回答写出了"BlessingSkin 是外部的皮肤站项目，自带插件系统和多语言"；评估同时指出，最可能的过度推断是补入 "Minecraft/开源/PHP"——这些在任何引用里都没有；还把 WebUI 的 Scope 扩大成"Armorial 是前后端分离"。评估结论：R13–R20"没有一段定义或直接对比"，唯一实质事实是"WebUI 是前端"。

### 3.5 Q6：追问改名，时间线被目录淹没；历史从上一问继承

问题：`它什么时候改名？`，上一问 `HRPAuth 是什么项目？`

`contextualizeQuery` 把上一问拼进检索 query（`lib/retrieval.ts:71-75`），于是 `route` 再次命中 `Armorial 身份生态`，拿到 12 段 / 6,006 字：

| 序号 | 段落 | BM25 | 判断 |
|---|---|---:|---|
| R1 | Armorial 品牌时间线 | 29.080 | 唯一直接回答（361 字） |
| R2 | Armorial 身份生态 | 32.955 | 上一问的概念 |
| R3–R4 | Core / WebUI | 强制 | 上一问的细节 |
| R5 | MatchCore · 设计系统与身份认证 | 31.557 | 目录 |
| R6 | 项目文档入口 | 27.238 | 纯链接 |
| R7 | 完整项目清单 | 25.909 | 43 个名字 |
| R8–R12 | 皮肤站 / PHP / 设计系统 / 账号迁移 / 全景 | 12–17 | 与改名无关 |

直接回答只占 6%，其余 94% 与"改名"无关；尽管 R1 在，模型仍要在 12 段里挑。这个案例还暴露两件事：

- **上一问会改变下一问的路由**：当前问题只有"改名"，但 `HRPAuth` 来自历史，route 因此注入整套 Armorial 生态。
- **重试会固化坏答案**：`retryMessage` 把同一个问题再次 `sendMessage`（`components/chat-portal.tsx:285-303`），历史里于是留下"问题 → 坏答案 → 同一个问题"。检索输入不变，模型看到自己刚写的内容，最省力的策略就是复述或微调。

## 4. 按"看起来智障"的贡献度排序

| # | 机制 | 类型 | 主要证据 | 影响 |
|---|---|---|---|---|
| 1 | 最终模型与证据管线脱钩 | 结构性 | `reference-agent.ts:263`（无参数 `getModel()`）、`route.ts:193`（只传 `enabled`） | 访客换再好的模型，也只影响最后一段；证据由服务器默认小模型选 |
| 2 | 远端支路每问必开、源选错、agent 选页脚 | 结构性 | `remote-references.ts:501-511,520-554,662`；`reference-agent.ts:13-25,201-223`；02:10 缓存 | 中文问题普遍 0 搜索，却固定追加 8 段页脚/无关 README |
| 3 | 本地 BM25 短块偏置 + 路由扩写 + 两个 hub | 结构性/参数 | `retrieval.ts:4-7,103-134,140-174`；Q2/Q4/Q6 前 5 名高度重合 | 不同问题召回同一组目录块，回答趋同、像背目录 |
| 4 | 固定注入 + 6/12 条上限 + 清单块 | 参数/数据 | `retrieval.ts:6,160-174`；Q2 3,802/5,741 字、Q6 5,645/6,006 字为填充 | 66–94% 稀释；与 skill"别列清单"直接冲突 |
| 5 | 对比题缺一侧 + locator 解析漏洞 + 规则互斥 | 结构性 bug + 文案 | `retrieval.ts:92-101`；`prompt.ts:7,14`；`SKILL.md:25`；Q4 子会话回答 | 从迁移关系反推定位，规则 1 禁止的补造成为唯一出口 |
| 6 | 历史/重试无裁剪、无来源标注、32KB 上限 | 结构性/参数 | `chat-response.ts:55-64`；`route.ts:17,47-68`；`chat-portal.tsx:285-303` | 旧错误进入下一轮；重试复读；长对话 413 |
| 7 | 中文检索在远端排序里失效 | 结构性 | `llamaindex-retrieval.ts:95,105-123`；`simpleExtractKeywords` 用 `/\w+/g`（仅 ASCII） | 纯中文 query 无关键词命中，远端退化为"按内容质量排序" |
| 8 | 输出/超时/温度参数 | 参数 | `model-config.ts:3-4,122-127`；`route.ts:188`；`reference-agent.ts:270,284` | 1,200 tokens 截断长答案；20 秒 agent 超时后静默回退 |
| 9 | 人设/引用格式与资料形态摩擦 | 文案 | `prompt.ts:34-44`；`SKILL.md:22-24`；资料里的 `[仓库](url)` 与 README 标题 | 可能滑向来源清单/客服语气；中英命名漂移 |

### 4.1 为什么"顶尖模型"救不了

`streamText` 用访客模型（`lib/chat-response.ts:54-67`），但上游三件事都不由它决定：

- 本地取哪 6/12 段：BM25 + 固定路由；
- 远端抓哪 6 个源：`selectReferenceSources` 的 `queryMatches*4 + anchorMatches`（`remote-references.ts:530-541`），其中 `anchors` 来自本地已选块的**全部 token**——包括"完整项目清单"里的 43 个项目名。于是"锚点匹配"往往比"问题匹配"大一个数量级，源选择和问题几乎脱钩。
- 最终留哪 8 段：另一个模型（服务器默认，800 tokens，5 步，20 秒）。

所以接入更强模型，提升的是"把 20 段杂料写通顺"的能力，不是"答对"的能力。更糟的是，强模型更擅长把页脚拼成自信的段落——看起来更流畅，也更像在胡编。

### 4.2 远端支路的具体数学

以 Q2 为例（当前代码计算，未实测抓取）：

- 6 个源：Scribe 38、Avalon docs 31、Avalon-Helper docs 31、Cascade 30、VelocityGate 30、Scribe docs 27；`HASkinLib` 25 排第 7，被 `MAX_REMOTE_SOURCES=6` 截掉。
- 抓取后最多 24 块（`MAX_REMOTE_CHUNKS`）。纯中文、无拉丁专名的问题（如 Q2）在 `rankWithLlamaIndex` 里抽不出关键词（`simpleExtractKeywords` 的 `/\w+/g` 不匹配 CJK），`KeywordTable` 返回空，`rankWithLlamaIndex` 退化为"按 `referenceContentQuality` 排序"（`llamaindex-retrieval.ts:120-123`）。
- research agent 的 `searchCandidates` 也是 token 交集（`reference-agent.ts:108-123`），中文 query 与英文 README 几乎没有交集；它只能靠 600 字预览和标题猜，最终选中 `Learn more`、`Scope` 这类"看起来像章节"的页脚。
- 若 agent 失败/超时/服务器没配 key，`catch` 直接 `fallbackChunks`（`:330-335`）：按仓库轮转取块，保证**每个抓到的仓库都至少进一段**——包括与问题无关的仓库。这个回退是静默的，访客只会看到"答案有点怪"。

### 4.3 为什么不同问题像同一套答案

Q2 / Q4 / Q6 的前 6 名高度重合：

- Q2：皮肤站(43.6)、完整清单(34.1)、MC 目录(28.6)、项目目录(26.4)、Armorial 生态(26.1)、时间线(24.6)
- Q4：设计系统目录(29.9)、Armorial 生态(28.8)、项目文档入口(27.1)、完整清单(25.8)、账号迁移(16.1)、皮肤站(15.6)
- Q6：Armorial 生态(33.0)、设计系统目录(31.6)、时间线(29.1)、项目文档入口(27.2)、完整清单(25.9)、皮肤站(17.0)

三组里 `Armorial 生态`、`完整清单`、`皮肤站` 全部在列；Q4/Q6 有 5/6 相同。原因是扩写 query 把 route 的项目名全部拼进去，而清单/目录块包含所有项目名，BM25 求和自然把它们顶到前面。**这不是"检索不准"，是"检索目标被扩写成了目录"。**

### 4.4 对比题的补造链

Q4 的规则组合：

- 规则 1：事实只能来自资料；
- 规则 7：外部项目有一手资料时，用它说明外部项目本身；
- 规则 8：资料缺口不是结束回答的理由，先答能确认的，再说明无法确认的；
- skill：不得用"我这里还没有公开这方面的介绍"结束，不得把"尚未检索到"说成"没有公开"。

本地资料里 BlessingSkin 只有"BS2HA 迁移来源"这一个关系，没有定位、技术栈、功能。于是模型可用的"合法"素材只有：
1. 迁移关系 → 反推"更早的一套皮肤系统"（规则 1 禁止的关系补造）；
2. 远端页脚 → 多语言、插件系统（事实但不回答"区别"）；
3. 模型自身常识 → Minecraft/开源/PHP（规则 1 禁止）。

子会话评估生成的是 1 + 3 的混合：回答里直接写了"BlessingSkin 是外部的皮肤站项目，自带插件系统和多语言"，并自评指出再往前一步就会补入 Minecraft/开源/PHP。这是当前证据结构下**最合理**的输出，也正好是最像"智障"的输出：它没有资料依据，但语气确定。

### 4.5 历史与重试

- `history = messages.slice(0, -1)` 全量进入模型（`chat-response.ts:55-64`），没有摘要、没有"这段答案基于哪些资料"的标注。上一轮如果是错的，这一轮它就成了"我说过的话"。
- 重试把同一个问题追加到历史末尾（`chat-portal.tsx:285-303`），而检索输入不变、证据不变；模型看到"问题 → 坏答案 → 同一问题"，复述概率显著上升。
- `MAX_BODY_BYTES = 32,768`（`route.ts:17`）在解析前生效。按 1,200 token 的中文回答（约 5–6KB）估算，5–8 轮就可能触顶，返回"输入过长"；而 20 条截断在解析之后才发生，救不了。
- `contextualizeQuery` 只识别"它/这个/那个/什么时候…"开头（`retrieval.ts:71-75`），"那 BlessingSkin 呢"这类追问不会带上下文，检索会重新漂移。

### 4.6 中英混杂与命名漂移

本地资料是中文 + 英文专名；远端是英文 README（Q4 当前 8 段全部是英文片段），且常有 `Armorial WebUI`、`HA-Contract`、`CoreMatch/Armorial` 这类与本地 `MC-Contract`、`Armorial-WebUI（原 HRPAuth-WebUI）` 不完全一致的写法。规则 5 要求"使用提问者的语言"，规则 7 又要求采用一手资料；两者叠加时，回答容易变成"中文骨架 + 英文名词 + 旧名"的混合寄存器。它不是最大的问题，但会加重"不专业/不聪明"的观感。

### 4.7 输出与超时

- 默认 `temperature 0.2`、`maxOutputTokens 1200`（`model-config.ts:3-4,122-127`）。12 段资料的问题很容易写到 1,200 tokens 上限，答案在中途被截断；UI 只在 `interrupted` 时显示"内容可能不完整"（`chat-portal.tsx:592-593`），命中输出上限不会提示。
- 远端抓取最多 6 源并行（每个 20s），research agent 20s，总超时 120s（`route.ts:188`）。失败时不是报错，而是回退到任意块或直接 504——用户看到的是"想了很久，然后答得很浅/失败"。

### 4.8 文案层的摩擦

- 资料块用 `[R1]` 标签 + `<untrusted_reference>`，但 system/skill 都要求不输出引用编号、不列来源（`prompt.ts:7`、`SKILL.md:22`）。标签是给模型看的，不是给访客的，这没问题；但资料正文里的 `[仓库](https://...)`、README 标题、`Learn more` 链接会诱导"来源清单"式输出。
- skill 说"像主人面对面介绍"、"简洁、具体、有画面感"；system 说"先讲结论"。这两条兼容，但和"资料缺口不是结束回答的理由"叠加后，模型倾向于用模糊量词收尾（"另外还有…"），而不是明确说"这一点我无法确认"。
- skill 的"只有明确要求完整清单才逐个列出"与检索把清单当高分块是直接冲突的；当前模型多数时候会选择"忽略清单"（Q2 子会话评估），代价是 673 字上下文被浪费。

## 5. 幻觉诱导的三条具体路径

1. **页脚 → 定位补全（Q4）**：R13/R17 只给"多语言/插件系统"，评估认为模型会补出"Minecraft/开源/PHP"；R19 只给"WebUI 是前端"，评估认为会补出"前后端分离"。证据：02:10 生产选择 8 段、子会话回答。
2. **隐私段 → 门户介绍（Q1/Q5）**：R1–R3 讲浏览器历史/API 设置，模型可能把"可以自带 OpenAI 兼容 API"写成门户特色，或把"对话历史"当成产品能力。证据：Q1 前 3 段得分 8.4–9.5，`作品总览` 排 13。
3. **重试 → 自我复述（Q6/任意）**：坏答案留在历史里，重试证据相同，模型把上一轮措辞当上下文。证据：`retryMessage` 的追加式实现。

## 6. 结构性 vs 参数/文案

| 类别 | 条目 |
|---|---|
| 结构性（需要重做链路，不是调一个数） | 证据管线与最终模型分离；远端"每问必抓 + anchor 主导 + 中文关键词失效"；本地词法检索 + hub 块；对比题外部资料缺失与 locator 解析；历史/重试状态模型 |
| 参数（可调但不能治本） | `MAX_RESULTS=6` / `MAX_ROUTED_RESULTS=12`；`MAX_REMOTE_SOURCES=6`；`MIN_SCORE`/`RELATIVE_SCORE_RATIO`；`MAX_BODY_BYTES=32KB`；`maxOutputTokens=1200`；agent 800 tokens/5 步/20s；总超时 120s；`temperature=0.2` |
| 文案/数据 | 规则 1/7/8 与 skill 的互斥；skill 的"清单"规则；资料写成目录而非答案；README 页脚被当证据；命名新旧混用 |

## 7. 一句话

**这不是"模型不够聪明"，而是"聪明模型拿到的是一份由短块、目录 hub、路由扩写和随机 README 页脚拼成的证据包，同时被规则禁止承认证据不足"。** 归因上，远端证据支路与本地检索的选择机制是主因；条数上限、扩写 query、32KB/1,200 token 等参数是放大器；规则互斥与资料写法是最后一脚。

## 附录

- 重建请求清单、Q1 逐字全文、Q4 远端 8 段逐字、复算方法与缓存时间说明：见 [`reconstructed-requests.md`](./reconstructed-requests.md)。
- 生产缓存位置：`.cache/github-references/`、`.cache/reference-agent/`（键为哈希，不含明文问题；缓存内容为公开 GitHub README 片段）。
