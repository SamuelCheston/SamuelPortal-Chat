# Go 迁移彩排

迁移规格见 [Go 迁移规格](adr/go-migration-spec.md)。应用仓为 `SamuelPortal-Chat`，资料和实验工作树分别为 `SamuelPortal-References` 与 `SamuelPortal-ModelLab`。

## 构建和本地运行

```sh
npm ci
make test-go
make release-go BUILD_ID=go-rehearsal
PORTAL_DATA_ROOT=/tmp/portal-reference-release MOCK_MODEL=true out/go-release/go-rehearsal/portal -listen 127.0.0.1:2800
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
  --portal ../SamuelPortal-Chat-Go/out/go-release/go-rehearsal/portal \
  --root ../SamuelPortal-Chat-Go --build-only --output /tmp/portal-go-baseline
```

发布前需要审阅旧版与 Go 版的逐题差异、编造数、基础题与远端题通过数、首段延迟、研究降级原因。浏览器需验收旧历史读取、Markdown、语言切换、搜索、导出、取消与重试。

## systemd 彩排与回滚

候选单元使用 `127.0.0.1:2800`。从 `deploy/systemd/` 安装用户级 Go 单元，并将环境文件放在 `~/portal-go/shared/env.local`。把发布工具复制到 `~/portal-go/bin/portal-release`。

```sh
release_id=$(~/portal-go/bin/portal-release -root ~/portal-go \
    -app "$PWD/out/go-release/go-rehearsal" -references /tmp/portal-reference-release)
~/portal-go/bin/portal-release -root ~/portal-go -activate "$release_id"
curl --fail http://127.0.0.1:2800/api/health
```

健康检查同时确认应用 `buildId`、`referenceVersion`、资料数量以及模型模式。通过健康检查的上一组应用与资料版本可以通过 `-rollback` 恢复。定时更新单元每十五分钟检查 `~/portal-go/desired.json`。其 `app` 与 `references` 字段分别为已构建的应用发布目录和资料包目录。通过原子写入该文件提交目标版本，健康检查失败时发布工具恢复上一组版本。

Go 版完成质量、浏览器与回滚验收后再切同源流量。经过反向代理时，检查 SSE 是否逐段送达以及客户端取消能否传播到模型端。

资料仓的定时同步会发布新的不可变资料包。可在 `desired.json` 把 `references` 指向 `~/portal-references/packs/latest` 对应的绝对路径，更新器在暂存时解析软链并固定具体版本。可启用 `samuel-portal-go-prewarm.timer` 预热中文译文缓存，聊天和预热共用缓存目录。聊天使用已有译文，缓存缺失时使用原始资料。预热同时在缓存目录原子发布 `chunk-translations-v2/index.json` 英文索引，索引绑定资料版本、引擎版本、术语表和每个原片段的内容指纹；运行中的 Portal 在请求之间切换到匹配的新索引，未覆盖的片段仍按原文召回，`/api/health` 的 `translationIndex` 报告覆盖率。开启 `SHARED_TRANSLATION` 后，PyBot 闲聊与 FAQ 的工作问句先译英、正文按提问语言回译，翻译失败时各环节保留原文。`TRANSLATION_TERMS` 逗号分隔，在项目名与别名之外追加翻译术语，支持 `原文=>目标表达` 映射指定译法（如 `门户主页=>Portal home page`），随每次翻译请求下发。兼容端点需要显式控制推理时，可设置 `OPENAI_ENABLE_THINKING` 或 `RESEARCH_OPENAI_ENABLE_THINKING`。留空时使用端点默认设置。

## 研究选证

Go 默认按规则选择证据。设 `PORTAL_RESEARCH_AGENT=true` 后，有候选资料的研究请求可以使用 `RESEARCH_OPENAI_*` 选证。研究模型只在 Go 已取得的候选池内搜索和读取，只可提交已读候选。每次最多五步、八次工具调用和 20 秒。未取得有效模型选证时使用原规则证据。`/api/health` 的 `referenceAgent.modelEnabled` 表示模型选证可用，`modelInvoked` 和 `toolChainCompleted` 记录实际运行结果。

`portal -prepare -local` 可重放固定候选。启用模型选证时，该模式只允许已提供候选快照的请求调用回环地址上的研究模型。使用前核对待重放输入和候选的可访问范围。

## 2026-12-13 本地彩排记录

- 同一份资料快照重复打包，得到相同清单和版本 `3cf02f36d7a50b44…`。清单含 30 个文件，健康接口报告 24 份引用文档。Go 产物独立启动并报告预期应用和资料版本。
- Next.js `c5a17f2` 与 Go 候选复用这份资料，分别记录 26 道原始题和 15 道多语言题的离线请求。该轮冻结请求时关闭了实时 GitHub 和模型翻译。两端在 Mock 模式下都返回兼容的 SSE 标头、文本片段与 `[DONE]`。
- Chromium 读取旧版 v1 记录，迁到 v2 后仍能切换、搜索、渲染 Markdown 和下载 JSON。语言切换后旧会话仍可打开。用本机模拟模型验证停止会断开上游，重新生成保留了中断的回答。
- 独立端口上的同源转发保留了旧版 Next.js 页面，只把 API 请求交给当前 Go 候选。Chromium 通过完整回答、流内错误、空回答和停止生成四种实际页面操作。每次响应均走 Go 的 UI SSE，停止生成后模拟模型连接确实关闭。
- 临时 systemd 单元验证了首次激活、`desired.json` 自更新、健康检查拒绝版本不符后的自动恢复，以及显式回滚。彩排使用两套不同的应用与资料版本，未切换生产流量。

同一台 RTX 4060 上，两套冻结请求由归档的 Bolt E2B Q4_K_M 作答，再由独立运行的 Bolt E4B Q4_K_M 逐题评分。每套跑一轮。

| 题集 | Next.js 严格通过 | Go 严格通过 | Next.js / Go 无依据断言数 | Next.js / Go 首段中位数 |
| --- | ---: | ---: | ---: | ---: |
| 原始题 | 18 / 26 | 18 / 26 | 3 / 2 | 133 / 111 ms |
| 多语言题 | 15 / 15 | 15 / 15 | 0 / 0 | 115 / 83 ms |

首段计时包含对本机答题模型的请求，独立于线上 HTTP 服务和代理。严格通过对远端题要求冻结请求中实际存在远端证据。离线对照关闭了实时抓取，因此扣除了 Go 在 Q22 和 Q25 得到的两次缺远端证据的通过判定。另行开启 GitHub 抓取后，把 6 道远端题的请求冻结并用相同模型评分。旧版首次通过 5 道，Go 首次通过 4 道。Go 修复 Scribe 的 M0–M7 小节选证后，Q22 单独复评通过，Q26 仍是两版共同失败项。复评使用的 Q22 提示词与最终代码重建结果完全一致。逐题分数、快照校验和及模型标识见 ModelLab 的 `docs/research/2026-12-13-go-migration-rehearsal.json`。

Q26 再次复跑时，Go 从 Open WebUI 官方文档的固定提交取得六段远端证据，涵盖已启用工具定义、Tool Search、完整历史与上下文压缩、RAG 注入、独立后台任务。匿名 GitHub API 限流时，程序对这些固定文档使用 GitHub 原始文件地址重试。本轮 E2B 和 E4B 都说明了输入体积来自整个请求，仍漏答部分要求，尤其是 RAG 模板和独立后台任务。原评分标准下未通过。前一轮模型评分曾把有缺项的答案判为通过，人工复核保留了未通过结论。[最终请求](/tmp/sp-openwebui.LT1h7SSD/Q26-with-schema.jsonl) · [E2B 输出](/tmp/sp-openwebui.LT1h7SSD/Q26-schema-e2b/round-1.json) · [E4B 输出](/tmp/sp-openwebui.LT1h7SSD/Q26-schema-e4b/round-1.json)

## 回答分流规则版

在同一台主机启动 `pybot2openai` 后，设置 `ROUTER_PYBOT_BASE_URL=http://127.0.0.1:2801/v1` 启用闲聊分流。闲聊判定在加载资料前执行，独立于下文的门户问答分档。门户前端和 Vicar-QQ 通过 `/api/chat` 的 `reasoningEffort` 字段表达偏好。省略或设为 `low` 时，完整的口语确认、泛追问和纯自我介绍也可以直接交给 PyBot，即使前一轮是资料问答。混合了具体任务的消息继续走 FAQ 和门户回答路径。值为 `high` 时，边界闲聊按现有权重走门户问答路径，明确的问候和寒暄仍走 PyBot。PyBot 收到当前问题和最近的闲聊历史。PyBot 在首段文本前遇到可重试错误或空流时，用默认回答目标重试一次。健康接口的 `answerRouting` 提供启用状态、请求数和回退次数。

Vicar-QQ 收齐 SSE 后一次发送整条 QQ 回复。Vicar-QQ 与门户共用主机和网络命名空间时，可将 Vicar 的 `portalChat.url` 配置为 `http://127.0.0.1:2800/api/chat`，省去公网代理往返。

在 PyBot 服务环境里设置 `PYBOT_FAQ_FILE` 并重启，再在门户设置 `ROUTER_PYBOT_FAQ=true`。门户先判断整条消息：需要核实的内容、多个实质问题、承接上文事实的追问和闲聊都直接走各自的路径，不查 FAQ。只有能独立理解、对象清楚、意图单一的常见问题才向 PyBot 请求一次基于 FAQ 的回答。PyBot 采用 FAQ 答案并覆盖整个问题时，门户展示该回复。没有采用时，PyBot 返回无参数的 `escalate_model` 工具调用，门户把原问题交给现有问答分流。FAQ 请求超过五秒或失败时也继续走现有问答。分流审计面板可看到 FAQ 查询结果。

FAQ 上游明确标记截断或过滤时，门户丢弃该次文本，转入普通问答。审计可区分截断、过滤、FAQ 未命中和闲聊空流。

`ROUTER_MODE` 默认为 `off`。在 aaPanel 管理的启动环境中设置 `ROUTER_MODE=rules` 后，T1 使用现有 `OPENAI_*` 答案模型。T0 默认使用同一目标，也可以通过 `ROUTER_T0_*` 指定低成本模型。T2 需要独立指定 `ROUTER_T2_MODEL`，并在使用不同端点时指定对应的 `ROUTER_T2_BASE_URL` 和凭据。Go 执行扩词和检索，规则版回答分流与研究选证开关独立。

离线彩排可运行 `ROUTER_MODE=shadow` 的 `portal -prepare -local`。在同一主机启动经校验的 ONNX 分类器，将 `ROUTER_SHADOW_URL` 指向其 HTTP 回环地址并用 `ROUTER_SHADOW_MODEL_VERSION` 固定包版本。命中硬规则时跳过分类，否则快照附带模型预测、规则档位、处理时间和故障原因。分类调用限时 150 ms，规则始终选定回答目标。分类只用于显式发起的本地快照，实时聊天继续走规则。

分流调试默认关闭。在服务的环境配置文件中设置 `ROUTER_DEBUG=true` 并重启后，模型和交接信息随 SSE 的 `text-start.providerMetadata.portal.routeDebug` 返回，答案正文仅包含回复内容。PyBot 闲聊按确定性规则裁决，旧选项 `ROUTER_DEBUG_NOISE` 已退役。详见 [PyBot 前置分流规范](adr/pybot-front-routing-spec.md)。

开发实例可设置 `ROUTER_PYBOT_ONLY=true`，让三档都指向同一个 PyBot 服务。规则模式沿用 `ROUTER_SIGNING_KEY`。该模式暂停跨模型交接和摘要生成，并在网页及 Vicar 呈现逐轮结果和 PyBot 正文。基于 FAQ 的回答进入 PyBot 正文。`/api/health` 的 `answerRouting.pyBotOnly` 和 `pyBotOnlyByTier` 可核对开关和三档累计次数。恢复原路由时关闭开关并重启。见 [ADR 0002](adr/0002-pybot-only-development.md) 和[开发模式规格](adr/pybot-thinking-spec.md)。

为 `ROUTER_SIGNING_KEY` 生成至少 32 字节的随机密钥，各实例使用同一份值并在重启和发版时保留。会话档位凭据随浏览器历史保存。缺少有效凭据时，服务从当前请求携带的最近消息重放确定性规则。历史档位最多把本轮抬到 T1。T2 用于本轮明确要求比较多个项目、查询项目最新版本或动态，或 T0/T1 上游在输出文本前发生可重试故障。采用远程资料的普通问答仍可由 T1 处理。

在候选实例验证 `GET /api/health` 的 `answerRouting`、低档空流升档、首个文本片段后的错误和取消。切回 `off` 可恢复默认回答目标。ModelLab 的前置分流 spec 定义后续训练和影子验收。

## Vicar 会话摘要

为 Vicar 摘要请求生成独立的随机服务密钥。门户通过 `PORTAL_SUMMARY_TOKEN` 读取密钥，桥接进程通过 `portalChat.summaryTokenEnv` 指定存有同一密钥的环境变量。远程连接使用 HTTPS 并验证证书。同机测试可用回环地址。

桥接进程通过 `POST /api/chat` 提交带有顶层 `"purpose": "summary"` 的请求，由门户校验 Bearer 凭据并使用摘要专用提示。摘要沿用站点默认模型，响应仍使用 SSE。Vicar 维护 Redis 中的两类摘要、原始话题到期时间与重试状态。清空门户端的摘要密钥会停用摘要接口。

## 对话路由审计

用 `openssl rand -hex 16` 生成一次性配对码，在 Go 服务启动环境中设置 `ROUTER_AUDIT_PAIRING_CODE`，然后重启。通过 HTTPS 打开 `/admin/routing` 并输入配对码。反向代理应保留访问域名的 `Host`。本机可打开 `http://127.0.0.1:2800/admin/routing`。

成功后配对码立即失效，已配对浏览器的服务器凭据没有到期时间。浏览器 Cookie 保存 400 天，每次打开面板续期。连续三次输入错误会全局锁定配对入口。凭据和失败次数保存在 `PORTAL_CACHE_ROOT/route-audit-access.json`，重启或修改环境变量均保留已有状态。首次启动时，设置配对码会启用面板。逐轮采集还需要访客在当前聊天请求中授权分享统计。

如需更换已配对的浏览器或解除锁定，由管理员停服并移走 `route-audit-access.json`，设置新配对码后再启动。这会撤销旧浏览器的凭据。有授权的审计记录保存在 `route-audit-consented-v1.json`。旧的 `route-audit.json` 仅供原先的运维排查，服务不会读入优化记录。

面板按新加坡时间展示每轮的规则命中、档位调整、实际模型与上游主机、尝试顺序和结果，可按日期、会话指纹或尝试档位筛选。它记录获授权的请求，包括默认模型、FAQ、PyBot 和回退。仅保留最近 500 轮且最长 30 天。会话指纹由请求携带的会话 ID 生成，记录中只有路由元数据。当前前置分流使用确定性规则，因此审计依据来自规则命中和档位变更。

最近 500 轮保存在 `PORTAL_CACHE_ROOT/route-audit.json`，同一实例重启后可继续读取。每个同时运行的服务进程使用独立缓存目录，以免覆盖审计记录。


## 访客参与优化

「隐私与使用边界」下的统计、自动分享和手动反馈彼此独立，默认关闭。三类优化记录由处理聊天请求的单个 Go 实例写入。服务会在启动时补查过期数据，并每分钟清理。多实例环境应各自使用独立的优化存储，切换生产实例时保持同一个写入实例处理样本和删除请求。

批准上线前用独立端口和合成问答验证三项开关及组合。确认反向代理保留 `Host` 和 `Origin`，并配置 HTTPS。代理及上游模型服务的普通日志只供运维，不回填优化样本。访问日志和监控不可采集 `/api/improvement` 的请求体或 `X-Improvement-Delete-Key` 请求头。检查生产配置和模型服务的实际留存后发布。

- `PORTAL_CACHE_ROOT/improvement-v1` 保存正文样本、日汇总和私有任务产物，须为服务账号独占的目录。正文自首次提交起保留最多 30 天，日汇总保留 90 天。正文、待删任务目录及可追溯分片不得加入传输、发布、版本控制、公开资料或长期备份。
- 撤销记录默认位于 `PORTAL_CACHE_ROOT/improvement-revocations-v1`，可用 `PORTAL_IMPROVEMENT_REVOCATIONS_ROOT` 放到独立的私有状态目录。恢复其他运行状态时保留当前撤销目录。若恢复临时快照，先在流量关闭时以当前撤销目录启动，待过期和撤销记录清理完成，再开放私有审核、训练和公共流量。不可用旧快照替换撤销目录。常规回滚仅切换应用和资料版本。
- 如需审核，配置 `PORTAL_IMPROVEMENT_REVIEW=true`，在服务主机上以受授权的服务账号连接 `PORTAL_CACHE_ROOT/improvement-v1/review.sock`。该套接口没有公共 HTTP 路由。列表只显示元数据，单条接口返回纯 JSON。用 JSON 查看器审核，拒绝时直接清除正文；训练审批须提供核实过的问答目标。
- 配置 `PORTAL_IMPROVEMENT_MODELLAB` 为可信 ModelLab 工作树的绝对路径，`PORTAL_IMPROVEMENT_WORKER=tools/improvement/run_reviewed_task.py`。如需模型或任务定义，另外设置 `PORTAL_IMPROVEMENT_MODELS` 为私有的只读资源目录。工作主机须具备可运行的 Bubblewrap 和 Python 3.11 或更新版本。通过同目录的 `model-lab.sock` 提交批准的样本 ID 和用途。任务禁网，写入限制在该任务的工作目录和临时文件系统。删除或到期会取消关联任务并清除工作目录。

用有权限的账号在本机发起审核或任务。下面的 `sample_id` 由审核列表取得。

```sh
review_socket="$PORTAL_CACHE_ROOT/improvement-v1/review.sock"
curl --fail --unix-socket "$review_socket" http://localhost/samples
curl --fail --unix-socket "$review_socket" "http://localhost/samples/$sample_id"
curl --fail --unix-socket "$review_socket" \
  -H 'Content-Type: application/json' -d '{"decision":"evaluation"}' \
  "http://localhost/samples/$sample_id/review"
task_socket="$PORTAL_CACHE_ROOT/improvement-v1/model-lab.sock"
jq -cn --arg id "$sample_id" '{purpose:"evaluation",samples:[$id]}' | \
  curl --fail --unix-socket "$task_socket" -H 'Content-Type: application/json' \
  -d @- http://localhost/tasks
```

训练和质量评测同时获批时使用 `both`。训练单独获批时使用 `training`。两种决定均须附 `targets`，每项只包含 `user` 和 `assistant`。通过审核即可进入相应用途。使用 `reject` 清除正文。ModelLab 工作约定见其 `tools/improvement/README.md`。
