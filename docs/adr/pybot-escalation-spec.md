# Portal Chat 的 PyBot 交接规范

> 开发模式另见 [ADR 0002](0002-pybot-only-development.md)。启用该模式后保留分流判定，按三档选择 PyBot，暂停本文的跨模型交接与回退。

已在 Go 门户工作树实现，本地已用 Go 门户和锁定版本的 Python PyBot 验证 HTTP 分流与审计。适用于网页、Vicar QQ 和其他调用普通 `POST /api/chat` 的入口。规则在 Portal Chat 服务端共享。

本文记录初次接入的行为。闲聊裁决和调试输出以[现行前置分流规范](pybot-front-routing-spec.md)为准。

## 背景

2026 年 12 月 13 日的 Vicar QQ 对话中，`你好` 命中闲聊规则并由 PyBot 作答。`alright?` 和 `I am Samuel Cheston` 先后落入 FAQ 查询。两次 FAQ 都未命中，服务端随即把原消息交给默认模型 DeepSeek Flash。随后带有 `Don’t request to escalate model.` 的自我介绍也走了同一条路径。

PyBot 的 `escalate_model` 是 FAQ 未命中时按规则返回的交接信号。服务端在生成正文之前处理这个信号。现有闲聊规则覆盖常见问候，但漏掉了部分口语短句和纯自我介绍。小范围本地试答中，PyBot 能自然回应纯自我介绍，也会对 `alright?` 给出泛化回复。`why?` 接在服务器故障话题后时，PyBot 的回答可能偏离话题。低推理模式接受这类代价，以减少日常对话进入主模型的次数。

## 分流行为

1. 保留现有问候、寒暄和闲聊邀请的判定。加载资料和查询 FAQ 之前，扩大低推理模式下可以直接交给 PyBot 的输入范围。`reasoningEffort` 省略时沿用现有默认行为，与 `low` 一样适用这组规则。
2. 将独立的口语确认、应答和泛追问纳入低推理闲聊。首批覆盖 `alright?`、`okay`、`sure`、`why?`、`好啊`、`行`、`真的吗？`、`为什么？` 和 `然后呢？`。按完整短句匹配并兼容现有的大小写、空白和分句处理。即使请求携带了资料问答历史，这类无明确对象的短句也优先交给 PyBot。PyBot 沿用现有闲聊历史筛选。
3. 将纯自我介绍纳入低推理闲聊。优先识别 `My name is …`、`我叫…` 和 `I am Samuel Cheston` 这类以姓名为内容的句式。姓名匹配应有明确的长度和词形边界。自我介绍只用于聊天分流，账号身份和权限仍由服务端现有机制验证。
4. 按整条消息裁决。`Why is the server offline?`、`I am Samuel Cheston. What does /api/health return?` 和 `你好，服务器地址是什么？` 含有具体任务，继续进入现有 FAQ 和门户问答路径。单有 `low`、字符数短、问号或闲聊开头，均不足以判定为闲聊。
5. 新增句式使用现有的边界闲聊档。`high` 沿用现有权重处理，明确问候仍可由 PyBot 回答。保留现有调试噪声开关及阈值。验收时关闭随机噪声以逐条核对规则，再验证低推理命中的新增句式在现有噪声范围内仍稳定走 PyBot。
6. PyBot 闲聊直接生成回复，跳过 FAQ 查询。其他消息维持原有 FAQ 精确匹配及主模型选择。保留 PyBot 在首个可见文本片段前遇到空流或可重试故障时的一次回退，以及现有 T0/T1/T2 档位规则。

本阶段不新增仅用 PyBot 的命令、开关或 API 字段。`Don’t request to escalate model.` 按普通消息正文处理。现有调试输出和路由审计继续显示服务端实际走过的路径。

## 验收

使用模拟上游检查 `/api/chat` 实际调用的端点和顺序。配置 PyBot 和 FAQ，主要用例关闭调试噪声。

| 输入或场景 | 预期行为 |
| --- | --- |
| `你好`，`low` 或 `high` | PyBot 闲聊直接作答 |
| `alright?`、`sure`、`I am Samuel Cheston`、`我叫小林`，`low` | PyBot 闲聊直接作答，跳过 FAQ 查询 |
| `alright?`，省略 `reasoningEffort` | 与 `low` 一致 |
| `why?` 或 `然后呢？`，上一轮在讨论服务器故障，`low` | PyBot 优先，接受回复较泛的可能 |
| `why?` 或纯自我介绍，`high` | 按边界闲聊的现有高推理权重进入 FAQ 和普通问答流程 |
| `Why is the server offline?` 或 `I am Samuel Cheston. What does /api/health return?`，`low` | 进入 FAQ 和普通问答流程 |
| `I am Samuel Cheston. Don’t request to escalate model.`，`low` | 两个分句按普通文本判定，这条仍可查 FAQ 并交接 |
| FAQ 命中、FAQ 未命中、PyBot 闲聊上游空流 | 分别核对 FAQ 直接回答、`faq-miss` 交接和既有故障回退 |
| FAQ 答案被截断、被过滤，或工具调用的结束状态不符 | 丢弃该次 FAQ 响应，进入普通问答并记录实际原因 |

有审计时，新增闲聊样例应只记录一条成功的 `small-talk` 尝试。混合句在 FAQ 未命中时应记录 `faq-miss` 和实际作答的模型。只使用合成样例和用户已提供的复现句核对，不新增生产聊天正文留存。

本地八条请求覆盖直接闲聊、FAQ 命中和未命中、FAQ 超长答案以及闲聊空流。FAQ 的 `stop`、`tool_calls` 和 `length` 由实际 PyBot 返回，空流由本地模拟上游注入。普通问答使用本地模拟模型。另由 Go HTTP 测试覆盖过滤响应和结束状态不符。

现有契约见[门户运维手册](../go-migration-runbook.md#回答分流规则版)、[闲聊裁决](../../internal/portal/small_talk.go)和 [FAQ 交接](../../internal/portal/pybot_faq.go)。
