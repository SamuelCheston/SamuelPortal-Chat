# SamuelPortal-Chat Go 版工作规则

- 本文件适用于 `go-migration`。SP 工作区中的 `SamuelPortal-Chat/` 是同一仓库的 Next.js `main` 检出。Go 服务同时提供 API 和 React 构建产物。
- 本地启动按 [README](README.md)准备 `SamuelPortal-References` 的版本化资料包，设置 `PORTAL_DATA_ROOT`，并用 `MOCK_MODEL=true` 验证基础流程。变更资料读取时核对包清单、内容版本和 `/api/health`。
- 前端改动按范围运行 `npm run lint`、`npm run typecheck`、`npm test`。Go 测试用 `make test-go`，发布产物用 `make release-go`。完整 CI 顺序见 [go-portal.yml](.github/workflows/go-portal.yml)。
- 聊天协议或路由改动同时核对服务端、前端流式消费者和相关测试。涉及 PyBot 接口时，对照 `pybot2openai` 的 `openapi.json` 和 SDK 测试。改动历史存储或读取时，用旧会话验证兼容性。
- 固定输入对照、浏览器验收、本地发布包和回滚入口见 [Go 迁移手册](docs/go-migration-runbook.md)。训练与评测入口位于 `SamuelPortal-ModelLab`。
