# PyBot 前置分流规范

> 普通对话已按[混合分流规范](pybot-hybrid-routing-spec.md)实施。本文保留早期规则与复现记录，裁决、交接和展示以混合分流规范为准。

> 开发模式另见 [ADR 0002](0002-pybot-only-development.md)。启用该模式后保留分流判定，按三档选择 PyBot，暂停本文的跨模型交接与回退。

适用于 Portal Chat 网页与通过 `POST /api/chat` 接入的 Vicar。本文定义 PyBot 闲聊的前置裁决、向问答链路交接的边界和调试输出契约。FAQ 匹配、目录接口与数据扩充由独立规范维护。

## 现状与复现

- 「请 pybot 穷举 faq 资料库条目」明确要求列出 PyBot 所用资料库的目录。截图中的回复经过 FAQ 交接后，把 PyBot 当成要检索的项目，并转而介绍 SamuelWiki 的 FAQ 栏目。
- 现有链路先判断整句是否属于闲聊。其余请求只要启用了 `ROUTER_PYBOT_FAQ`，就把原句发给 PyBot 查一次 FAQ。PyBot 只按规范化后的问句精确匹配。它将条目展开为问法到答案的映射，没有目录查询能力。未命中且调用方声明了交接工具时，它返回 `escalate_model`。门户随后按原句准备普通问答，未向主模型说明本轮的 FAQ 查找范围和结果。
- 本地 `faq.json` 有 109 条问答和 471 个问法，来源索引有 109 条。SamuelWiki 自身的 FAQ 页面属于站点文档，PyBot 的 FAQ 文件是另一份资料。截图可以确认回复结果，本地文件只能证明当前工作区的配置和实现。
- 旧版调试配置可能向闲聊权重加入范围为 `[-0.6, 0]` 的随机扰动。权重为 0 的普通句子在扰动小于 `-0.5` 时会被判为闲聊，包括原本不匹配任何闲聊规则的任务。截图中的 `-0.020827…` 未越过这一阈值。
- 旧版门户可以把调试前缀写进 SSE 正文，同时在元数据里标记前缀。工作区的 Vicar-Armorial 消费端已实现按元数据移除前缀，截图对应的部署版本仍需核对。

[旧交接规范](pybot-escalation-spec.md) · [SetFit 前置分流规范](../../../SamuelPortal-ModelLab/docs/research/2026-12-12-setfit-router-plan.md) · [门户聊天入口](../../internal/portal/server.go) · [闲聊判定](../../internal/portal/small_talk.go) · [FAQ 交接](../../internal/portal/pybot_faq.go) · [FAQ 数据](../../../pybot2openai/faq.json) · [FAQ 加载](../../../pybot2openai/faq.go)

## 前置裁决

同一输入、上下文和配置产生相同的路由。按整条消息裁决。只在明确称呼位识别 PyBot，例如「请 PyBot 讲个笑话」或「PyBot，讲个笑话」。去掉称呼后仍以全句识别意图。普通提及、引语、代码和同名词保持原意。「PyBot 是什么」中的 PyBot 是问题对象。

| 条件 | 行为 |
| --- | --- |
| 全句由明确问候、寒暄或致谢组成 | 直接使用 PyBot 闲聊，支持 low、high 及省略 |
| 全句属于已有的闲聊邀请、纯自我介绍或短确认、短追问 | low 和省略时走 PyBot。high 交给常规问答链路 |
| 具体问题、操作请求、含任务的混合消息，或无法判定 | 保留原句，交给常规问答链路 |

按已定决策，上一轮在排查故障时，low 的独立「为什么？」或「然后呢？」仍先交给 PyBot，并使用原有的闲聊历史筛选。当前句提供具体对象或动作时，例如「为什么 HRPAuth 会返回 503？」或「然后呢？继续查服务日志」，按完整任务处理。明确点名 PyBot 是在选择处理入口，无法处理的任务可以交接。现有首个可见文本前的闲聊上游故障回退、整轮取消及截止时间继续适用。

### FAQ 交接边界

「请 PyBot 穷举 FAQ 资料库条目」在前置分流中归为明确的数据任务，PyBot 是受请求执行者，FAQ 资料库是操作对象。FAQ 目录结果应来自实际加载的资料，范围和总量由 FAQ 实现提供。首批内容范围已定为门户、Vicar 和有来源可复核的项目常见问题。目录功能由另一项工作负责，本次分流修订后请求仍通过现有问答链路。

### 调试输出

`ROUTER_DEBUG` 只控制观测。启用后，实际作答模型和交接信息位于 SSE `text-start.providerMetadata.portal.routeDebug`。网页、Vicar 和后续对话历史的正文只接收答案。旧配置项 `ROUTER_DEBUG_NOISE` 已退役。旧客户端仍可识别历史消息中的 `routeDebugPrefix`。

## 验收

从 `POST /api/chat` 用本地模拟上游验证实际请求顺序、SSE 正文与调试元数据。

| 用例 | 通过条件 |
| --- | --- |
| `请 PyBot 穷举 FAQ 资料库条目` | 原问题交给现有问答链路；闲聊模型调用为 0 |
| `PyBot 是什么？` | PyBot 保留为问题对象 |
| `请 PyBot 讲个笑话`、`Please ask PyBot to tell me a joke` | low 时走 PyBot，PyBot 收到去掉称呼后的闲聊内容 |
| `你好`、`alright?`、`我叫小林` | low 及省略时按旧规则由 PyBot 作答 |
| 上一轮是故障问答，本轮 `why?` 或 `然后呢？`，low | PyBot 优先且无 FAQ 预查 |
| `你好，今天服务器还能进吗？`、`为什么 HRPAuth 会返回 503？` | 保留任务、时间和对象；闲聊模型调用为 0 |
| 调试开关开启 | 路由与默认相同，调试信息只出现在 SSE 元数据 |
| 闲聊上游在正文前空流，或发出正文后失败 | 空流沿已有回退策略处理，正文发出后遵循原有 SSE 失败语义 |

SetFit 的启用继续通过 ModelLab 的独立门禁。既有双语评测中，规则版、SetFit 模拟裁决和全高档分别通过 11/32、10/32 和 8/32。

[ModelLab 双语评测](../../../SamuelPortal-ModelLab/docs/research/2026-12-13-setfit-grouped-rehearsal.md) · [当前运维手册](../go-migration-runbook.md#回答分流规则版)
