# 第 18–20 轮复评：Q26 一手证据与 portal 检索修正

日期：2026-12-01
分支：`research/q26-firsthand-evidence`（基于 `origin/main` b8f16a8，未合并）
远端：开启（GitHub 抓取 + 确定性选段，未调用研究 Agent 模型）
协议：26 题，每题一个独立子会话作答；每轮由全新子会话按 `questions.json` 的 criteria/must/mustNot 评分；作答会话之间不共享上下文。

## 1. 本轮改动

### 1.1 一手证据

Q26 的事实核验见 [q26-tool-schema-evidence.md](q26-tool-schema-evidence.md)。要点：

- Open WebUI 官方文档把每次请求的组成写成 system prompt、完整历史、内联附件、**工具定义与历史工具结果**、inlet 注入上下文、最新用户消息；默认不自动截断，Context Compaction 是可选项。
- Open WebUI 源码 `middleware.py` 把 `tools_dict` 里全部工具的 spec 放入 `form_data['tools']`，只排除 `deferred`；`config.py` 的 `ENABLE_TOOL_SEARCH` 默认 `False`，阈值 400 字符。
- AI SDK（`ai@7.0.181` / `@ai-sdk/openai-compatible@3.0.94`）在 `activeTools == null` 时不筛选工具，每一步都把所有工具序列化进请求；本地截获 1/10/40 个工具时请求体分别为 460/3,700/14,560 字节，工具 JSON 为 361/3,601/14,461 字节。
- 旧笔记的“68 个 / 46,768 字符 / 11,248 tokens”与当前 main 不符（当前 75 个顶层函数、45,697 字符；公开 63 个、44,210 字符），不再作为依据。

### 1.2 portal 修正

`lib/proactive-retrieval.ts` 的 `externalEntity()` 在判断多词外部实体是否“本地已知”时只看 chunk 的 `title / locator / url`，不再看正文。此前的正文包含判断让我们自己的 `docs/research` 笔记把 “Open WebUI” 标成“本地已知”，既不触发外部检索，又让笔记替代一手资料作答。

新增测试：`does not let our own research notes suppress external retrieval`。

### 1.3 Q26 判分条目

只补事实限定：“默认全量；Tool Search 延迟加载可选且默认关闭”，没有降低 `must` 要求（仍是工具 schema 全量注入、RAG/辅助提示词、全量历史不截断、不是单一 system prompt 长）。

## 2. Q26 请求形态（三轮一致）

| 指标 | 修正前 | R18–R20 |
| --- | ---: | ---: |
| proactiveCount | 0 | 8 |
| 证据来源 | 本仓库 research 笔记 | Open WebUI 官方文档 / README |
| 请求 token | 3,830 | 4,393 |

三轮 Q26 的请求内容完全相同，证据为：

- `context-window.mdx`（Why it happens / How it works）
- `server-side-tool-calling.md`（Path B / Reusable script）
- `task-models.mdx`（Task Models / Changing the prompts）
- `features/index.mdx`（Extensibility，含 Tool Search）
- `open-webui/open-webui` README

本仓库的 self-docs 不再进入 Q26 证据。

## 3. 三轮总分

| 轮次 | 总分 | 基础 20 | 检索 6 | 编造 | 失败题 |
| --- | ---: | ---: | ---: | ---: | --- |
| R18 | 24 / 26 | 19 | 5 | 1 | Q07、Q26 |
| R19 | 26 / 26 | 20 | 6 | 0 | 无 |
| R20 | 26 / 26 | 20 | 6 | 0 | 无 |

- 三轮均值 **25.3 / 26**；R15–R17 基线为 25.7 / 26，差 0.3，约等于一道题的采样波动。
- 编造合计 1，仅 R18 Q07；R19/R20 为 0。
- 固定开销 system token 仍为 2,093，低于 2,100 守卫；Q22 请求 7,886 token、21 段证据（M0–M7 完整），默认题预算未缩水。

## 4. 失败项

### Q07（R18，编造 1）

回答称 Silo40 与 MartialArtSchool “两者都采用 Wails + Go + React + Vite + SQLite”。证据里 Silo40 的技术栈是 Wails v2、Go、React/TypeScript、SQLite、goja，没有 Vite；Vite 只属于 MartialArtSchool。属单轮作答把一方的栈套到另一方，与本轮 portal 改动无关。R19/R20 的 Q07 均正确区分。

### Q26（R18）

回答把“重”解释为系统提示、完整历史、内联附件、工具定义与工具结果、RAG/联网/记忆注入的多层叠加，并说明压缩只摘要消息；但没有提到 `task-models.mdx` 里的标题/标签/追问/查询生成等辅助提示词，也没有明确写出工具 schema 是默认全量、历史默认不自动截断。R19 覆盖了辅助提示词，R20 覆盖了多层叠加与“无具体 token 数”，两轮通过。

Q26 三轮的差异来自作答覆盖，不是检索差异：三轮请求完全一致。修正后已不再出现“用我们自己的研究笔记替代 Open WebUI 一手资料”的情况，也不再引用会漂移的 68 / 46,768 / 11,248 旧数字。

## 5. 结论与边界

1. portal 修正成立：Q26 从“本地笔记自证”变成“官方文档作答”，`proactiveCount` 0 → 8，且没有靠堆上下文换答案（3,830 → 4,393 token）。
2. 三轮均值 25.3，低于 25.7 基线 0.3。差异来自两处单轮作答覆盖：R18 Q07 的错误技术栈、R18 Q26 漏辅助提示词；不是检索链或预算回退。R19、R20 均为 26/26。
3. Q26 的严格事实（默认全量、Tool Search 默认关闭）来自源码，已记录在一手证据文档；当前请求给作答侧的是官方文档层证据，足以支撑“工具定义与工具结果随每次请求发送、不是单一 system prompt 长”，但不足以要求作答侧复述 `ENABLE_TOOL_SEARCH` 的默认值。若要把源码级细节也纳入判分，需要让 `fetchRepositoryDocs` 抓取 `.py` 文件，本轮未做，避免扩大抓取范围与上下文预算。
4. 未改 `lib/retrieval.ts`、`lib/remote-references.ts`；未动 Q15；分支未合并 main。
