# Go 迁移彩排

迁移规格见 [Go 迁移规格](adr/go-migration-spec.md)。应用仓为 `SamuelPortal-Chat`，资料和实验工作树分别为 `SamuelPortal-References` 与 `SamuelPortal-ModelLab`。

## 构建和本地运行

```sh
npm ci
make test-go
make release-go BUILD_ID=go-rehearsal
PORTAL_DATA_ROOT=/tmp/portal-reference-release MOCK_MODEL=true out/go-release/go-rehearsal/portal -listen 127.0.0.1:3320
```

从仓库根目录运行前，按下一节准备资料包。Go 使用仓库的前端产物。部署产物在 `out/go-release/go-rehearsal`。它包含 Go 二进制、React 产物、消息和固定 Skill。当资料由独立仓提供时，设置 `PORTAL_DATA_ROOT` 为包含 `references-manifest.json` 和 `content/` 的目录。设置 `PORTAL_CACHE_ROOT` 将运行缓存放在发布目录之外。模型配置通过环境变量传入，使用原有的 `OPENAI_*`、`RESEARCH_OPENAI_*`、`MOCK_MODEL` 与 `GITHUB_TOKEN` 等名称。Node 用于构建 React。

## 同步资料与生成发布包

在资料仓中构建工具并同步到该仓生成目录。进行真实 GitHub 同步时为这个进程注入 `GITHUB_TOKEN`。

```sh
cd ../SamuelPortal-References
go test -race ./...
go build -o /tmp/portal-sync ./cmd/portal-sync
/tmp/portal-sync -root .
/tmp/portal-sync -root . -pack /tmp/portal-reference-release
```

资料包包含 Markdown、项目配置和文件校验清单，门户启动时验证内容版本。只用人工正本进行彩排时，可加 `-canonical-only`，并根据实际资料数量设置彩排的最低引用数。

## 固定输入与对照

在实验仓使用 `tools/quality-loop/evaluate.py`。先生成本地资料请求快照，再审阅题目及证据。在两个版本上用相同的资料、模型、评分员、开关和题集复跑。通过两个站点的 `/api/chat` 对照首段输出和研究降级，用固定候选快照排除实时 GitHub 变化。

```sh
cd ../SamuelPortal-ModelLab
PORTAL_DATA_ROOT=/tmp/portal-reference-release python3 tools/quality-loop/evaluate.py \
  --portal ../SamuelPortal-Chat/out/go-release/go-rehearsal/portal \
  --root ../SamuelPortal-Chat --build-only --output /tmp/portal-go-baseline
```

发布前需要审阅旧版与 Go 版的逐题差异、编造数、基础题与远端题通过数、首段延迟、研究降级原因。浏览器需验收旧历史读取、Markdown、语言切换、搜索、导出、取消与重试。

## systemd 彩排与回滚

候选单元使用 `127.0.0.1:3320`。从 `deploy/systemd/` 安装用户级 Go 单元，并将环境文件放在 `~/portal-go/shared/env.local`。把发布工具复制到 `~/portal-go/bin/portal-release`。

```sh
release_id=$(~/portal-go/bin/portal-release -root ~/portal-go \
    -app "$PWD/out/go-release/go-rehearsal" -references /tmp/portal-reference-release)
~/portal-go/bin/portal-release -root ~/portal-go -activate "$release_id"
curl --fail http://127.0.0.1:3320/api/health
```

健康检查同时确认应用 `buildId`、`referenceVersion`、资料数量以及模型模式。通过健康检查的上一组应用与资料版本可以通过 `-rollback` 恢复。定时更新单元每十五分钟检查 `~/portal-go/desired.json`。其 `app` 与 `references` 字段分别为已构建的应用发布目录和资料包目录。通过原子写入该文件提交目标版本，健康检查失败时发布工具恢复上一组版本。

Go 版完成质量、浏览器与回滚验收后再切同源流量。经过反向代理时，检查 SSE 是否逐段送达以及客户端取消能否传播到模型端。

资料仓的定时同步会发布新的不可变资料包。可在 `desired.json` 把 `references` 指向 `~/portal-references/packs/latest` 对应的绝对路径，更新器在暂存时解析软链并固定具体版本。可启用 `samuel-portal-go-prewarm.timer` 预热中文译文缓存，聊天和预热共用缓存目录。兼容端点需要显式控制推理时，可设置 `OPENAI_ENABLE_THINKING` 或 `RESEARCH_OPENAI_ENABLE_THINKING`。留空时使用端点默认设置。

## 回答分流规则版

`ROUTER_MODE` 默认为 `off`。在 aaPanel 管理的启动环境中设置 `ROUTER_MODE=rules` 后，T1 使用现有 `OPENAI_*` 答案模型。T0 默认使用同一目标，也可以通过 `ROUTER_T0_*` 指定低成本模型。T2 需要独立指定 `ROUTER_T2_MODEL`，并在使用不同端点时指定对应的 `ROUTER_T2_BASE_URL` 和凭据。`RESEARCH_OPENAI_*` 继续处理检索、选证和翻译。

为 `ROUTER_SIGNING_KEY` 生成至少 32 字节的随机密钥，各实例使用同一份值并在重启和发版时保留。会话档位凭据随浏览器历史保存。缺少有效凭据时，服务从当前请求携带的最近消息重放确定性规则。

在候选实例验证 `GET /api/health` 的 `answerRouting`、低档空流升档、首个文本片段后的错误和取消。切回 `off` 可恢复默认回答目标。ModelLab 的前置分流 spec 定义后续训练和影子验收。
