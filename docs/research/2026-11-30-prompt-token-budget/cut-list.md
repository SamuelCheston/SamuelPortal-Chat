# 可执行裁剪清单（按收益/代价排序）

>- 排序依据：每轮可避免的 token × 触发频率 ÷ 改动与回归风险。
> - 所有 token 数字来自 [token-composition.md](token-composition.md)；没有生产实测。
> - 本清单只描述设计，不在本任务中修改实现。

## P0：低风险、可直接做

### 1. 单项目/生态问题设检索预算，砍掉长尾

- 位置：[`lib/retrieval.ts`](../../../lib/retrieval.ts) 的 `MAX_RESULTS`、`MAX_ROUTED_RESULTS` 与 `retrieveReferences`。
- 现状：单项目问题选 12 个 chunk（2,986 token），其中只有 2 个是核心（385 token），87% 是尾部。
- 动作：按意图设上限，而不是按“路由/非路由”设上限。
  - 单项目：最多 3 个 chunk。`project-further` 对应段 + 所属生态段；只有问改名时才加 `history`。
  - 生态：所属生态段 + `route.required`（当前皮肤站为 5 个）+ 最多 1 个补充段，上限 1,500 token。
  - 作品总览：`作品总览` + 项目目录开头 + 1 个生态概览段，上限 700 token。
  - 对比：每侧 1 个主资料段，上限 2,000 token。
- token：单项目 −2,850/轮；生态 −2,280/轮；作品总览 −760/轮。
- 预期效果：盲测中“少而准”一侧在无冗余维度 5 vs 2，覆盖度只低 1 分；补 1 个生态概览段可补回覆盖。
- 风险：少数“顺带问关系”的问题会少一点背景；`route.required` 必须保留，否则会漏掉主链项目。
- 验证：给 20 个代表问题加断言（选中 locator 集合 + token 上限），不比较模型输出。

### 2. 把 `welcome.md` 移出项目问答语料

- 位置：[`content/references/welcome.md`](../../../content/references/welcome.md)、[`lib/references.ts`](../../../lib/references.ts) 的 `loadReferenceCorpus`。
- 现状：作品总览问题会选中 5 个 `welcome` chunk，共 730 token，其中“隐私”重复出现两次，还有“对话与浏览器历史”“从哪开始”。
- 动作：项目问答语料只保留 `projects`、`project-further`、`ecosystems`、`history`。`welcome` 的隐私/使用说明改由 UI 文案或单独的“关于本站”入口承担；如果必须保留，只在明确问“这个网站/隐私/怎么用”时路由 1 个 chunk。
- token：作品总览 −730/轮；其他问题 0。
- 预期效果：盲测里带 `welcome` 的一侧被评价为“清单、隐私说明和重复块稀释回答”；删掉后回答更聚焦，也避免把隐私说明混进作品介绍。
- 风险：用户问“历史保存在哪里”时失去现成答案；用一条路由规则兜底即可。
- 验证：`retrieveReferences("Samuel有哪些作品")` 不再包含 `documentId=welcome`；新增“隐私/怎么用”路由测试。

### 3. 合并 `SYSTEM_PROMPT` 与 `SKILL.md` 的重复规则

- 位置：[`lib/prompt.ts`](../../../lib/prompt.ts) 第 4–28 行、[`content/skills/portal-fixed/SKILL.md`](../../../content/skills/portal-fixed/SKILL.md)。
- 现状：两处都讲“第一人称、不虚构、不输出引用编号/来源清单、不要求核查、不写免责声明、资料缺口不要一句收尾”。固定成本 1,252 token。
- 动作：保留一份 7 条规则 + 一句“意图语气”指令，约 409 token。合并后仍保留：事实边界、不可信 reference、无引用/无免责声明、比较规则、缺口处理、指代处理、客服话术禁令。
- token：−843/轮（−67%）。
- 预期效果：规则不再互相覆盖或重复；盲测没有发现“规则少导致跑题”的迹象。
- 风险：`tests/prompt.test.ts` 目前断言了具体句子，需要同步改成断言语义而不是原文。
- 验证：用 10 个问题比对合并前后的回答约束（不输出编号、不写来源清单、不虚构）；保留现有 prompt 边界测试的意图。

### 4. 外部主题的弱匹配门禁

- 位置：[`lib/retrieval.ts`](../../../lib/retrieval.ts) 的 `MIN_SCORE`/`RELATIVE_SCORE_RATIO` 与 [`lib/remote-references.ts`](../../../lib/remote-references.ts) 的 `needsRemoteReferences`。
- 现状：问“Open WebUI 的系统提示为什么重”会注入 1,496 token 的本地弱匹配（设计系统、部署、SDK），没有一条能回答该问题。
- 动作：先算 query token 对本地证据的覆盖率；覆盖率 < 0.3 时不注入本地 chunk，直接走远程或明确说“本地没有这条资料”。不要在低覆盖时用 BM25 的相对阈值硬凑 6 条。
- token：外部问题 −1,500/轮。
- 预期效果：避免模型拿“设计系统/部署”去解释外部产品，减少跑题；远程证据不被本地噪声稀释。
- 风险：某些问题本地只有一条关键证据、覆盖率也低；保留“单条高置信命中”例外。
- 验证：新增“Open WebUI/CosyVoice/火星基地”三类问题的 0 本地 chunk 断言。

### 5. 不再注入 skill 的 `name`/`description`

- 位置：[`lib/prompt.ts`](../../../lib/prompt.ts) 第 20–24 行。
- 现状：`description` 是技能发现用的元数据，对本次回答没有作用，却每次注入。
- 动作：只注入合并后的 instructions；`name`/`description` 留在文件里供维护与未来技能路由使用。
- token：−40 左右/轮。
- 预期效果：无行为变化。
- 风险：几乎没有。
- 验证：现有 skill 解析测试不受影响；prompt 快照更新。

## P1：收益最大，但需要 A/B 后再改

### 6. 研究 Agent 默认关闭，改用确定性选择

- 位置：[`lib/reference-agent.ts`](../../../lib/reference-agent.ts) 第 14–25、293–346 行；[`app/api/chat/route.ts`](../../../app/api/chat/route.ts) 第 192–195 行。
- 现状：只要 `remoteChunks.length > 1` 且模型可用，就会启动最多 5 步的工具循环。它只做“从已排序候选里选 ID”，不写答案。已有确定性 fallback（`fallbackChunks` + `withComparisonCoverage`）。
- 动作：默认走确定性路径：`rankRemoteChunks` 的 top-N + 对比覆盖。只有同时满足以下条件才启动一次选择调用：
  1. 本地覆盖率 < 0.3，或问题点名了语料外的外部对象；
  2. 问题属于对比、最新/实时，或明确问外部资料；
  3. 候选 chunk > 8。
- 触发后也不要 5 步循环：给 8 条“标题 + locator + 200 字符预览”，单次选择，输出 ≤300 token；需要原文时最多读 1 次、1,500 字符。
- token：未触发 0；触发时约 800–1,200/轮，替代当前 1,600–25,000/轮（常见多步 6k–25k）。
- 预期效果：多数问题不再为“重排 24 个已排序 chunk”付一次完整模型调用；对比问题继续由确定性覆盖逻辑保证两侧都有证据。
- 风险：这是本清单唯一可能影响答案质量的项。必须先做 20 题 A/B（含 5 个对比题、5 个最新题），确认确定性选择不输，再删循环。
- 验证：A/B 对比“Agent 选择”和“top-N + 覆盖”的引用命中率与答案事实一致性；保留 `researchRemoteReferences` 的 `enabled` 开关做灰度。

### 7. 如果保留 Agent，压缩它的输入预算

- 位置：[`lib/reference-agent.ts`](../../../lib/reference-agent.ts) 的 `MAX_SEARCH_PREVIEW_CHARS`、`MAX_READ_CHARS`、`MAX_CHUNK_CHARS`、`MAX_TOTAL_CHARS`。
- 动作：预览 600→200 字符；读取 4,000→1,500；选中总量 12,000→6,000；`MAX_AGENT_STEPS` 5→2。
- token：单轮 Agent 从 6,000–25,000 降到约 2,000–5,000（−60% 到 −80%）。
- 预期效果：保留“让模型挑证据”的能力，但不再把多轮工具结果全量重发。
- 风险：长 README 的关键段落可能在 1,500 字符之后；用 locator/标题先筛，必要时再读。
- 验证：对比压缩前后的引用命中率；只对对比/最新题开启。

### 8. 远程资料的单块与总量上限

- 位置：[`lib/remote-references.ts`](../../../lib/remote-references.ts) 第 19–22 行、[`lib/reference-agent.ts`](../../../lib/reference-agent.ts) 第 19–21 行。
- 现状：单块最多 4,000 字符，选中总量最多 12,000 字符（约 6,079 token）。
- 动作：单块 1,500 字符，总量 4,000 字符（约 2,026 token）。
- token：−3,000 到 −4,000/外部问题。
- 预期效果：README 的开头通常已包含定位、组成和状态；尾部多为安装、License、徽章，删掉对回答影响小。
- 风险：少数项目的关键信息只在 README 后半段；保留“命中标题/定位时允许一次长读”的例外。
- 验证：10 个远程问题的引用段落是否仍覆盖定位、职责、状态三项。

## P2：护栏，防止长对话和自定义参数放大成本

### 9. 历史裁剪从“20 条 / 32KB”改为“6 条 / 1,200 token”

- 位置：[`app/api/chat/route.ts`](../../../app/api/chat/route.ts) 的 `sanitizeMessages` 与 `MAX_BODY_BYTES`。
- 现状：典型 4 条历史只有 287 token；上限由请求体 32,768 字节决定，中文约 4,944 token，英文约 8,192 token。
- 动作：保留最近 6 条消息或 1,200 token，先到者为准；成对丢弃，保证最后一条是 user；不做摘要调用（摘要本身是额外模型调用）。
- token：典型 0；最坏 −3,700 到 −7,000。
- 预期效果：长对话不再把早期答案反复带入；短对话无变化。
- 风险：超过 3 轮的指代可能丢失；`contextualizeQuery` 已经会把上一问拼进 query，保留它。
- 验证：长对话 fixture 断言总 token 与最后一条角色；指代测试保持通过。

### 10. 输出上限护栏

- 位置：[`lib/model-config.ts`](../../../lib/model-config.ts) 的 `MAX_CUSTOM_OUTPUT_TOKENS`。
- 现状：默认 1,200，但浏览器可设到 32,000。
- 动作：默认保持 1,200；自定义上限降到 4,000，或在 UI 明确提示“会显著增加费用”。
- token：默认 0；防止单次 32,000 输出。
- 预期效果：作品介绍不需要 32k 输出；避免一次误设造成费用尖峰。
- 风险：少数用户确实需要长输出；用显式提示而不是静默限制。
- 验证：model-config 测试更新上限断言。

### 11. 包装标签只保留安全语义

- 位置：[`lib/prompt.ts`](../../../lib/prompt.ts) 的 `buildReferenceContext`。
- 现状：每个 chunk 有 `[Rn]` 标签 + `<untrusted_reference id="Rn">`；`[Rn]` 与“不输出引用编号”的规则相冲突。
- 动作：保留 `<untrusted_reference>`（提示注入防护），去掉 `[Rn]` 标签；如果排查需要编号，用不进入模型的日志。
- token：−8 到 −10/chunk，约 −100 到 −200/轮。
- 预期效果：减少“模型看到编号就想引用”的倾向；安全边界不变。
- 风险：`tests/prompt.test.ts` 明确断言 `[R1]`，需要同步改测试；调试时少一个定位锚点。
- 验证：prompt 注入测试仍通过；回答中不出现 `[R1]`/`[S1]`。

## 不建议做

| 方案 | 为什么不做 |
| --- | --- |
| 把所有项目资料常驻进 system prompt | 语料 16,018 token，且每次请求都付；还会让模型在长清单里抓错重点 |
| 用摘要模型压缩历史 | 每轮多一次模型调用，成本和延迟都高于直接丢弃旧消息；作品问答很少超过 3 轮 |
| 把 reference 放进 system prompt | 会破坏前缀缓存：system 每轮都变，历史和 system 都无法复用 |
| 为每个问题动态生成工具集 | 工具定义变化会让前缀缓存整体失效；本项目最终回答本来就没有工具 |
| 引入 RAG 引用模板 `[1][2]` | 与“不输出引用编号/来源清单”的产品决策直接冲突，且增加 155 token 级模板 |
