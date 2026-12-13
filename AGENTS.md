# SamuelPortal-Chat 工作规则

- 本文件适用于 `main` 上的 Next.js 门户。Go 门户位于同一仓库的 `go-migration` 分支，在 SP 工作区中由 `SamuelPortal-Chat-Go/` 单独检出。
- 本分支维护自己的 `content/references/` 和资料同步脚本。修改双语 UI 时同时检查 `messages/en.json` 和 `messages/zh-CN.json`。资料与翻译缓存的维护流程见 [README](README.md#内容同步与语言基线)。
- 本地开发使用 `npm ci` 和 `MOCK_MODEL=true npm run dev`。CI 入口为 [ci.yml](.github/workflows/ci.yml)，其中 `npx next typegen` 在类型检查之前运行。根据改动范围运行 `npm run lint`、`npm run typecheck`、`npm test` 和 `npm run build`。
- 涉及回答或检索质量时，按[质量门禁](docs/quality-gate.md)记录模型与资料配置。部署和回滚见[验收手册](docs/deployment-acceptance.md)及[自更新手册](docs/self-update.md)。启用自更新的环境会跟踪 `origin/main`。
