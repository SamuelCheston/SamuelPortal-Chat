# SamuelPortal-Chat Go 迁移规格

服务端迁到 Go，浏览器继续使用 React。首发保留现有功能和中英文回答质量，访客模型配置按本规格移除。旧站继续服务，Go 版本验收通过后再切换。

## 仓库与构建

- **门户应用仓**拥有 Go 服务、React 前端、站点提示词、固定 Skill、部署和 API 契约测试。检索、研究 Agent 和上下文预算作为 Go 内部包。React 复用现有组件，构建产物由 Go 同源提供。生产运行只需 Go 二进制、前端产物和运行数据。页面语言协商、Cookie、元数据、安全响应头和站点资源随服务端入口一并迁移。[Go 页面入口](../../internal/portal/web.go) · [响应头](../../internal/portal/server.go)
- **资料与同步仓**拥有项目配置、人工资料、生成分片格式和 Go 同步 CLI，通过版本化资料包交付给门户。
- **模型实验与评测仓**拥有 Python 训练和剪枝、评测题集、评分和候选模型验收。消费门户 HTTP 接口及有版本的可重放请求样本。

## API 与浏览器兼容

- `POST /api/chat` 支持当前前端的 `messages[].parts` 请求。保留 AI SDK 的 SSE 协议，响应声明 `x-vercel-ai-ui-message-stream: v1`，正常结束标记为 `data: [DONE]`。录制旧版完整回答、流内错误、空回答和停止生成四种情况，用现有 React 聊天组件验收 Go 响应。[请求处理](../../internal/portal/server.go) · [流式响应](../../internal/portal/model.go) · [前端传输](../../components/chat-portal.tsx)
- API 验收覆盖 JSON 错误体和状态码、429 的 `Retry-After`、请求大小和并发上限、超时和客户端取消。连接取消后，上游生成也取消，并且同一个请求只释放一次并发名额。[请求限制](../../internal/portal/server.go)
- `GET /api/health` 保留浏览器和发布脚本使用的字段及语义。`buildId` 改由 Go 产物提供，发布校验仍能确认运行的是目标版本。纳入资料数量、同步状态、模型模式和诊断字段的兼容测试。[健康接口](../../internal/portal/health.go) · [发布和回滚](../go-migration-runbook.md)
- 同源切换。浏览器端保留已有语言 Cookie，并读取会话历史 v1 和 v2。浏览器验收覆盖中英文、Markdown、会话切换与搜索、导出、停止与重试。[语言设置](../../lib/locale.ts) · [历史存储](../../lib/chat-storage.ts)

## 站点模型配置

- 移除访客的模型设置入口及前端读写和发送逻辑。聊天模型由站点 `OPENAI_*` 配置，研究模型由 `RESEARCH_OPENAI_*` 配置。验收覆盖站点默认模型、独立研究模型、`MOCK_MODEL` 和未配置状态。[站点模型配置](../../internal/portal/config.go)
- 过渡期接受旧页面发送的空配置。对仍携带有效设置的旧标签页返回现有 `{ "error": "…" }` 格式和本地化的刷新提示，状态为 HTTP 400。请求中的地址、模型名、生成参数和密钥均不得被用于模型调用或写入日志。通过伪造 `modelConfig` 的契约测试验证这一点。该策略由规格选定，用于让旧标签页明确感知模型入口已移除。[旧配置处理](../../internal/portal/server.go)
- 切换期间保留旧的浏览器配置键供旧站回滚。Go 版前端不访问该键。会话历史使用单独的存储键，可以继续读取。[会话存储](../../lib/chat-storage.ts)

## 检索与回答验收

- 以准备切换前确认的旧站提交和冻结的资料快照为对照。记录聊天模型、研究模型、评分模型和影响检索的开关。旧版基线固定到可复现的源码与资料版本。
- 固定资料、输入和上游响应，从旧版采集可重放用例。逐例检查聚焦问题、别名和中英文查询路由、候选顺序、研究 Agent 工具链与降级、片段翻译、上下文截断和提示词组装。远程 Markdown 分块和关键词排序是 LlamaIndex TS 的替换边界，差异与受影响题一同记录。[请求编排](../../internal/portal/prepare.go) · [远程切块与排序](../../internal/portal/remote.go) · [研究工具](../../internal/portal/research.go)
- 隔离可变因素。用固定远端响应验证检索，用相同模型和评分配置对比真实接口回答，再单独做有限的 GitHub 实时验证。评测同时报告逐题、基础与远程分组、编造数、研究降级原因及首段输出延迟。沿用原 26 题并纳入现有多语言题集，绝对阈值在同输入下复跑旧版后确定。已记录的历史成绩只作参考。[对照运行方式](../go-migration-runbook.md#固定输入与对照)
- 门户仓用契约测试验证实际 HTTP 服务，并提供评测 CLI 所需的可重放输入。实验仓按版本运行评分与训练验收。当前 Vite 直接加载的 TS 内部模块，要逐项换成对同一个 Go 服务或 CLI 的调用，避免评测走另一套检索实现。[评测 CLI](../../internal/portal/commands.go)

## 资料与发布

- 资料包记录格式版本和内容版本。保留现有 Markdown frontmatter、`projects.json`、英文正本优先级和同步状态语义，明确哪些文件由同步工具更新。同步失败时继续提供上一份成功的分片。门户通过资料包版本固定输入，发布记录保存应用版本和资料版本。[资料包和发布校验](../../internal/release/release.go) · [同步状态](../../internal/portal/health.go)
- 在独立端口用旧页面验证 Go API，再验证 Go 托管 React 的完整部署。彩排用独立缓存与可写资料目录。验收覆盖二进制、自更新、systemd 启动、资料同步、部署路径中的 SSE 和健康检查失败时回滚。应用与资料版本作为一对记录，回滚可找回对应组合。[systemd unit](../../deploy/systemd/samuel-portal-go.service) · [发布流程](../go-migration-runbook.md)
- 完成 API 和资料格式验证后，再迁移仓库历史与 CI。每个拆出的仓库都能独立构建或运行其交付物，跨仓验证固定版本。门户与模型推理服务通过 HTTP 连接。旧站保留到浏览器、API、检索质量、三仓构建和部署回滚均验收通过。[模型接入](../../internal/portal/model.go)
