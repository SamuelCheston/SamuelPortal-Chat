# SetFit + MiniLM 回答前置分流方案

## 背景与现状

主链路 [route.ts](../../app/api/chat/route.ts) 目前已有两条服务端模型通道:[server-model-targets.mjs](../../lib/server-model-targets.mjs) 提供 chat(OPENAI_*)与 research(RESEARCH_OPENAI_*)两个目标,[model.ts](../../lib/model.ts) 按调用方选取。检索侧 [retrieval.ts](../../lib/retrieval.ts) 已于 2026-12-12 重构为信号独立检测 + `resolveIntent` 单一优先级表裁决。服务端不持有会话状态,messages 每次全量重放。

目标:引入 SetFit(all-MiniLM-L6-v2 + logistic head)做前置分流,决定回答送到哪个后置 API(tier)。前置模型只输出路由决策,不产出任何面向用户的内容。升级方向单向右锁:会话内一旦使用高档,后续不再降级。

非目标:不改动检索、预算、提示词链路;不做档位内的模型自动评测;不引入 Python 常驻服务。

## 路由器形态

路由器实现为纯决策工具,与生成流完全隔离:

```
route_answer({ query, historySignals }) -> { tier, confidence, reason }
```

决策分三层,顺序固定,新规则只允许进裁决表,禁止散落的否定链(沿用 retrieval 重构的教训):

1. **硬规则层(不走模型)**:welcome/导航单条、隐私与不剧透聚焦等在 [retrieval.ts](../../lib/retrieval.ts) 已是确定性判定,直接给出 tier,模型不得推翻。
2. **SetFit 分类层**:输入为当前问题(可拼接上一条用户消息的短上下文),输出各 tier 概率。置信度落入灰区时保守上抬一级。
3. **单向升级合并层**:`最终 tier = max(本轮决策, 会话已锁定 tier)`。

请求内升级另行规定:低档调用失败或空流时重试高档,并将会话锁定为高档。该规则是确定性逻辑,不依赖分类器。

## 单向升级的落地

推荐**无状态重放**:不落盘会话 tier,而是对本轮 messages 中所有历史 user 消息重跑分类器取 max。MiniLM 单条约 20–50ms,≤10 轮约 300ms,在 120s 超时预算内可忽略。选择理由:

- [ecosystem.config.cjs](../../ecosystem.config.cjs) 配置了 `max_memory_restart=1G`,纯内存 Map 被重启清空后会出现静默降级,破坏"不降级"语义;
- 重放天然容忍多实例,不需要粘滞会话;
- 与现有链路"每次请求自带完整历史"的形态一致,不新增客户端契约。

备选(内存 Map + TTL,miss 时回落重放)第一版不做。

## 训练设计

### 标签体系

起步三类,映射到 tier 与 env 配置:

| tier | 含义 | 后置目标 |
| --- | --- | --- |
| T0 | 本地/廉价直答(welcome、导航、简单事实) | 现有 chat 通道(低成本模型) |
| T1 | 标准问答(本地证据充分) | 现有 chat 通道(默认模型) |
| T2 | 重研究(远程检索、选证、译文路径) | 现有 research 通道 |

标签集是主仓与训练仓之间的契约,必须版本化。改标签须同步改主仓映射表,并加一致性测试锁住两条路径语义,防止分叉。

### 数据来源与冷启动

- SetFit 本身是 few-shot 设计,每类 50–100 条可起步。
- 冷启动用弱标注:`resolveIntent` 的现有信号(是否需远程检索、是否译文路径、是否研究选证路径)+ [quality-gate](../../tools/quality-loop/gate.mjs) 场景跑批结果自动生成,人工抽验。
- 上线后记录 (query, 决策 tier, 置信度, 影子决策) 日志,作为二轮训练语料。

### 已知局限

分类器输入只有 query 文本,而"该走哪个 API"实际强依赖检索结果(本地命中与否、是否触发远程研究)。第一版只做 query 级预判,检索后的升级由确定性规则兜底。若要融合检索置信度特征,SetFit 不够,需换 encoder + 特征拼接的小 MLP,复杂度明显上升——第一版不做。

## 运行时选型

| 方案 | 结论 | 理由 |
| --- | --- | --- |
| Python sidecar(FastAPI + setfit) | 否 | 多一个进程、部署单元与健康面,常驻约 500MB,与"不臃肿"直接冲突 |
| **ONNX 导出 + onnxruntime-node 进程内** | **是** | SetFit = MiniLM encoder + 小 head;`optimum` 导出 encoder(int8 量化后约 25MB),head 权重一个 JSON,mean-pool + softmax 在 TS 约 30 行;tokenizer 用 `ort.Tensor.fromTokenizer` 直接读 `tokenizer.json` |
| transformers.js | 否 | 无法直接跑 SetFit head,还要引入额外依赖 |

CPU 推理约 20–50ms/条,相对整体链路延迟可忽略。

## 主仓改动范围(纯增量)

- `lib/router/`:ONNX 加载、特征拼接、三层裁决合并,约 200 行。
- tier → env 映射:按 `ROUTER_*` 新增一组配置(`.env.example` 同步),T0/T1/T2 各自指向 OpenAI 兼容目标;未配置 router 时保持现有双通道行为不变(空配置不改语义)。
- [route.ts](../../app/api/chat/route.ts) 在 `resolveRetrievalQuery` 前插入一次 `route_answer` 调用,结果传入 [model.ts](../../lib/model.ts) 的目标解析。
- [health route](../../app/api/health/route.ts) 上报 router 状态与模型版本。

## 降级与测试

- 产物缺失、加载失败、推理异常 → 回落硬规则 + 默认通道;health 显式返回降级状态与原因,不静默。
- 路由决策日志记录原条数、决策、灰区命中与影子决策(若未升级本会选什么),供成本与阈值复盘。
- 回归测试用假推理层做故障注入,不依赖真实网络;覆盖:硬规则优先、灰区上抬、单向锁定(含历史重放)、产物缺失降级。
- 常驻测试纳入 `npm test`,运行超过 5 秒的部分用环境变量门控。

## 建仓建议:训练单独建仓,运行时留主仓

建议拆分,只拆训练侧(新仓如 `portal-router-training`):

- **训练仓承载**:Python 训练管线(torch/transformers/setfit 依赖 GB 级)、retrain 迭代、训练语料与评测集、模型卡。retrain 频率远高于主应用发版,不应跟 Next.js 构建走。
- **主仓承载**:`lib/router/` 运行时、tier 配置、测试。权重不进主仓 git(当前 .git 仅 33MB,无必要膨胀)。
- **产物分发**:模型权重延续 `/g/samuelportal-models` 归档惯例,部署脚本按版本号拉取;产物 schema = encoder ONNX + head JSON + tokenizer + manifest(含版本与 SHA-256)。
- **两仓契约仅三样**:标签集定义、产物 schema、灰区阈值默认值。训练仓写 MODEL_CARD,主仓以映射测试锁定。

## 风险与观察点

- 单向升级 + 灰区上抬的组合使高档使用率只升不降,长会话基本全走高档。这是既定语义,但上线后须统计"路由器 vs 全高档"的成本差,否则分流失去意义;灰区阈值依据影子决策数据再调,首版给保守值。
- `resolveIntent` 信号弱标注与人工判定可能存在系统性偏差,首轮训练后需在独立集上分语言(中/英)分别报告准确率,任一保护项明显回归则先修标签再扩数据。

## 分阶段落地

1. 主仓先落**规则版 tier 裁决表**(硬规则 + 检索后确定性升级 + 单向锁定 + 重放),不接模型,验证接口与语义。
2. 训练仓建数据管线,弱标注 + 人工抽验,产出首版 SetFit 并导出 ONNX。
3. 主仓接入 ONNX 推理层,shadow 模式只记日志不生效,比对模型决策与规则决策。
4. 影子数据达标后启用分类层裁决,灰区阈值按实测确定。
