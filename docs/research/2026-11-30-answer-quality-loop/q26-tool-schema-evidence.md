# Q26 一手证据：工具 schema 是否全量进入模型请求

日期：2026-12-01
范围：只查事实，不改判分口径。证据取自 Open WebUI 官方文档/源码、Vercel AI SDK 源码与本地实测。

## 1. 结论先说

1. **默认是全量注入**。Open WebUI 把当前解析出的每个工具的完整 spec（name / description / parameters）放进请求体 `form_data["tools"]`；AI SDK 的 provider 也把每个工具序列化成 `{type:"function", function:{name, description, parameters}}`，每一步都随请求发给模型。
2. **存在可选的延迟加载**，但默认关闭。Open WebUI 的 Tool Search 由 `ENABLE_TOOL_SEARCH` 控制，默认 `False`；打开后才会把超过 400 字符的 schema 延迟，未超过的仍全量发送。
3. 因此 Q26 的准确表述应是：“**默认每次请求携带全部工具 schema；不是单一 system prompt 长**。Open WebUI 另有一个默认关闭的 Tool Search 延迟加载选项。”
4. 顺带发现一个 portal 侧问题：本地 `docs/research` 生成分片里提到 “Open WebUI”，反而让外部实体识别认为“本地已知”，于是 Q26 没有触发外部检索，答案引用了我们自己的研究笔记而不是 Open WebUI 一手来源。这是需要修的检索行为，不是判分口径。

## 2. Open WebUI 一手证据

### 2.1 官方文档：每次请求转发的内容

来源：[Context Window / Prompt Too Long](https://docs.openwebui.com/troubleshooting/context-window/)（抓取于 2026-12-01）。原文：

> The "prompt" a model sees is the **entire conversation**, not just the message you just typed. Every time you send a new message, Open WebUI forwards:
> - Your system prompt
> - The **full chat history** (every previous user/assistant turn in that conversation)
> - Any **attached files** that are inlined into context (not retrieved via RAG)
> - Any **tool definitions** and prior **tool call results**
> - Any **inlet-injected context** (from filters, RAG, web search, memories, etc.)
> - Your newest user message

同页：

> Open WebUI does **not** silently truncate your conversation. It ships one optional, off-by-default mechanism, **Context Compaction** … Apart from that opt-in, Open WebUI does no automatic context trimming, by design.

### 2.2 源码：所有工具 spec 进入请求体

固定到 `open-webui/open-webui` main `926f826eaef6179c092a936eede6c7363e425975`（2026-12-01）。

[`backend/open_webui/utils/middleware.py`](https://github.com/open-webui/open-webui/blob/926f826eaef6179c092a936eede6c7363e425975/backend/open_webui/utils/middleware.py#L2946-L2950)：

```python
form_data['tools'] = [
    {'type': 'function', 'function': tool.get('spec', {})}
    for name, tool in tools_dict.items()
    if name not in deferred
]
```

`tools_dict` 是该请求解析出的全部工具（内置工具、用户工具、MCP 工具），`spec` 就是完整的函数 schema。只有 `deferred` 集合里的工具被排除；`deferred` 来自下面这个默认关闭的开关。

### 2.3 延迟加载是可选功能，默认关闭

[`backend/open_webui/config.py`](https://github.com/open-webui/open-webui/blob/926f826eaef6179c092a936eede6c7363e425975/backend/open_webui/config.py#L2284-L2302)：

```python
ENABLE_TOOL_SEARCH = os.getenv('ENABLE_TOOL_SEARCH', 'False').lower() == 'true'
TOOL_SEARCH_DEFER_THRESHOLD = int(os.getenv('TOOL_SEARCH_DEFER_THRESHOLD', '400'))
```

[`backend/open_webui/utils/tool_search.py`](https://github.com/open-webui/open-webui/blob/926f826eaef6179c092a936eede6c7363e425975/backend/open_webui/utils/tool_search.py#L42-L69)：

```python
async def get_tool_search_config() -> dict | None:
    """Tool search settings, or None when the feature is off."""
    if not await Config.get('chat.tool_search.enable'):
        return None
    ...

def select_deferred_tools(tools_dict, config):
    """Sorted names of tools whose schema exceeds the threshold and that are not always loaded."""
    return sorted(
        name for name, tool in tools_dict.items()
        if (config['defer_builtin_tools'] or tool.get('type') != 'builtin')
        and not any(fnmatch.fnmatchcase(name, pattern) for pattern in patterns)
        and len(JSONCodec.dumps(tool.get('spec') or {})) > config['defer_threshold']
    )
```

即：功能关闭时 `config is None`，`deferred` 为空，所有工具都进入请求；功能打开后也只延迟“schema 序列化后超过阈值”的工具。

### 2.4 builtin.py 的规模（修正旧口径）

按同一 commit 的 [`backend/open_webui/tools/builtin.py`](https://github.com/open-webui/open-webui/blob/926f826eaef6179c092a936eede6c7363e425975/backend/open_webui/tools/builtin.py) 用 AST 复核：

| 口径 | 数量 | 签名 + docstring 字符数 |
| --- | ---: | ---: |
| 全部顶层函数 | 75 | 45,697 |
| 公开顶层函数（去掉 `_` 前缀） | 63 | 44,210 |

旧研究笔记里的“68 个顶层工具函数、46,768 字符 ≈ 11,248 tokens”是对更早版本的近似，且未区分公开/私有函数；当前 main 已变化，不应再把 68 / 46,768 当作当前事实引用。实际启用哪些内置工具还取决于 feature 开关、模型能力和用户权限，因此稳定的说法是“数十个工具、数万字符量级”，而不是固定数字。

## 3. Vercel AI SDK 一手证据

本仓库实际依赖：`ai@7.0.181`、`@ai-sdk/openai-compatible@3.0.94`。

### 3.1 源码：默认全部工具，每一步都发给模型

- 默认不过滤：[`ai/src/generate-text/filter-active-tools.ts`](file:///home/lnb/SamuelPortal-Chat-answer/node_modules/ai/src/generate-text/filter-active-tools.ts) 在 `activeTools == null` 时原样返回 `tools`。
- 每一步先过滤再序列化：[`ai/src/generate-text/stream-text.ts`](file:///home/lnb/SamuelPortal-Chat-answer/node_modules/ai/src/generate-text/stream-text.ts) 中 `filterActiveTools(...)` → `prepareTools(...)`。
- 每一步把这些工具传给模型：[`ai/src/generate-text/stream-language-model-call.ts`](file:///home/lnb/SamuelPortal-Chat-answer/node_modules/ai/src/generate-text/stream-language-model-call.ts)：

```ts
const result = await resolvedModel.doStream({
  ...callSettings,
  tools: stepTools,
  toolChoice: stepToolChoice,
  ...
});
```

- OpenAI-compatible provider 把每个工具映射进请求体：[`openai-compatible-prepare-tools.ts`](file:///home/lnb/SamuelPortal-Chat-answer/node_modules/@ai-sdk/openai-compatible/src/chat/openai-compatible-prepare-tools.ts)：

```ts
openaiCompatTools.push({
  type: 'function',
  function: {
    name: tool.name,
    description: tool.description,
    parameters: tool.inputSchema,
    ...
  },
});
```

并在 `openai-compatible-chat-language-model.ts` 的请求 args 中带上 `tools: openaiTools`。

### 3.2 官方文档原文

来源：[AI SDK Core — Tools and Tool Calling](https://ai-sdk.dev/docs/ai-sdk-core/tools-and-tool-calling)（抓取于 2026-12-01）。

> The description function is resolved before the tool definition is sent to the model for each generation step.

> It is an array of tool names that are currently active. By default, the value is `undefined` and all tools are active.

> Some providers include tool definitions in the cached portion of a request. If the order of those definitions changes between otherwise similar requests, the provider may not be able to reuse the cached prefix as effectively.

> `toolOrder` controls only the order of tool definitions sent to the provider.

### 3.3 本地实测：请求体里到底有多少

用本仓库的 SDK 版本跑 `generateText`，自定义 `fetch` 截获真实请求体，工具使用同一个最小 schema（两个字段）：

| 声明工具数 | 请求体里的工具数 | 工具 JSON 字节 | 整个请求体字节 |
| ---: | ---: | ---: | ---: |
| 1 | 1 | 361 | 460 |
| 10 | 10 | 3,601 | 3,700 |
| 40 | 40 | 14,461 | 14,560 |

结论：所有声明工具都出现在请求体里，体积随工具数线性增长（该最小 schema 约 362 字节/工具；真实工具带长描述和更多参数会更大）。没有“按需只发被调用工具”的默认路径。

## 4. 对 Q26 的影响

- 判分要点“工具 schema 全量注入”成立，但要限定为**默认行为**：Open WebUI 的 Tool Search 是可选、默认关闭。
- 更准确的预期答案：重的是整包请求（system、完整历史、附件、全部工具定义与历史工具结果、RAG/联网/记忆注入、最新消息），不是单一 system prompt；默认不自动截断；工具定义默认全量。
- 不应再引用“68 个 / 46,768 字符 / 11,248 tokens”这类会漂移的固定数字；用“数十个工具、数万字符量级”或按固定 commit 复核后的数字。
- 不把可选的 Tool Search 延迟加载说成默认行为。

## 5. 发现的 portal 问题

Q26 的 `proactiveCount = 0`，请求里没有一条 Open WebUI 一手资料；证据全部来自本仓库自己的 `docs/research` 生成分片。原因是 `externalEntity()` 判断“本地是否已知”时用了 chunk 全文本包含：我们自己的研究笔记在正文里提到 “Open WebUI”，于是被当成“本地已知”，既没有触发外部检索，也没有丢弃本地片段。

修法与验证见下一节（代码改动后补）。原则：外部实体是否“本地已知”，不能由我们自己写的、非该项目一手来源的研究笔记来决定。

## 6. portal 修法与验证

改动：`externalEntity()` 判断多词外部产品是否“本地已知”时，只看 chunk 的 `title / locator / url`，不再看正文。单字基础设施名（redis、docker 等）仍按原有 token 规则处理。这样我们自己的研究笔记在正文里提到 Open WebUI 时，不会再把该实体标成“本地已知”。

新增测试：`does not let our own research notes suppress external retrieval`。

round-18 重建 Q26 请求后的结果：

- `proactiveCount` 从 0 变为 8。
- 最终证据里不再出现本仓库的 `generated-samuelportal-chat.docs.en`，改为 Open WebUI 官方资料：
  - `open-webui/docs/docs/troubleshooting/context-window.mdx`（“Any tool definitions and prior tool call results”）
  - `open-webui/docs/docs/reference/server-side-tool-calling.md`
  - `open-webui/docs/docs/features/administration/task-models.mdx`
  - `open-webui/open-webui` README
- 请求上下文 4,393 token，低于此前的 3,830 仅小幅上升，说明不是靠堆上下文换答案。

Q26 判分条目只补了一个事实限定：“默认全量；Tool Search 延迟加载可选且默认关闭”，没有降低 must 要求。

## 7. 三轮复评

见 `round-18-20-evaluation.md`。
