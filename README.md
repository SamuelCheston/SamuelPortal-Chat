# SamuelPortal-Chat

Samuel 的第一人称作品门户。访客可以用中文或英文查询作品、项目生态和游戏。服务端使用 Go，React 页面由同一个服务提供。对话会话保存于访客浏览器。本页对应 `go-migration` 分支。Next.js 版使用 [main 分支的 README](https://github.com/SamuelCheston/SamuelPortal-Chat/tree/main#readme)。

## 本地运行

应用需要一份来自 `SamuelPortal-References` 的资料包。用该仓的 `portal-sync -canonical-only -pack /tmp/portal-references` 生成开发资料包。若需要完整资料，先运行该仓的 GitHub 同步，再生成资料包。

```sh
npm ci
npm run build
PORTAL_DATA_ROOT=/tmp/portal-references MOCK_MODEL=true go run ./cmd/portal
```

默认端口为 `127.0.0.1:2800`。运行真实模型时，将 `.env.example` 中的配置注入进程环境。Go 负责扩词、检索和默认选证，`OPENAI_*` 配置作答模型。`RESEARCH_OPENAI_*` 配置译文预热；另设 `PORTAL_RESEARCH_AGENT=true` 可启用模型选证。通过 `GET /api/health` 检查应用版本、资料版本和模型模式。

访客可以在输入框手动选择作答模型。可选清单由 `OPENAI_MODELS` 白名单决定，留空时回退到聊天端点的 `/v1/models`，并通过 `GET /api/models` 公布；默认模型始终在清单内，清单不可用时隐藏选择器，行为与未启用该功能时一致。手动选择后直接用所选模型作答，跳过 `ROUTER_MODE` 分档与上游失败升档；清单外的模型名由服务端拒绝。

```sh
npm run lint
npm run typecheck
npm test
make test-go
make release-go
```

生产产物由 Go 可执行文件、React 构建产物、消息和固定 Skill 组成。模型训练、剪枝与回答评测位于 `SamuelPortal-ModelLab`。发布和回滚见 [Go 部署手册](docs/go-migration-runbook.md)。
