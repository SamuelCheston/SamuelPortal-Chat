# SamuelPortal-Chat

Samuel 的第一人称作品门户对话应用。访客可以直接提问，门户用主人（Samuel）的口吻介绍作品、生态与游戏，而不是客服式应答或证据审查。

- 框架：Next.js 16（App Router）+ React 19 + TypeScript
- 模型：任意 OpenAI 兼容接口（服务端环境变量，或访客在浏览器里自带的配置）
- 资料：`content/references/*.md` 与定时同步生成的 `content/references/generated/*.md` 本地检索；英文为源，中文仅作翻译与过渡；本地资料不足时，按白名单从 GitHub 抓取公开资料，并由一个受限的检索 Agent 挑选证据
- 会话：多段对话只在访问者浏览器本地保存，可切换、删除或导出 Markdown / JSON
- 语言：简体中文 / English

本页适用于 `main` 的 Next.js 版。维护 Go 门户时请使用 [Go 迁移分支的 README](https://github.com/SamuelCheston/SamuelPortal-Chat/tree/go-migration#readme)。Go 版从独立的 [SamuelPortal-References](https://github.com/SamuelCheston/SamuelPortal-References) 读取资料包。

## 目录结构

```
app/                 页面、布局、API 路由（/api/chat、/api/health）
components/          聊天界面、Markdown 渲染、主题与语言切换
lib/                 模型接入、检索、远程资料、限流、存储、提示词等
content/references/  本地知识库（Markdown；generated/ 为同步产物，默认不提交）
content/config/      项目清单与生态路由配置（projects.json）
content/skills/      固定 Skill（portal-fixed/SKILL.md）
i18n/ messages/      语言协商与文案
tests/               Vitest 测试（仅 lib 层）
docs/adr/            架构决策记录
```

## 环境要求

- Node.js >= 20.9（`next` 的 `engines` 要求）
- npm（仓库带 `package-lock.json`，用 `npm ci` 安装）

## 环境变量

复制 `.env.example` 为 `.env.local`（已被 `.gitignore` 忽略），按需填写：

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `OPENAI_API_KEY` | 视情况 | 服务端模型的 API Key。设置 `MOCK_MODEL=true` 时可留空；访客自带模型配置时也可留空。 |
| `OPENAI_BASE_URL` | 否 | OpenAI 兼容接口地址，默认 `https://api.openai.com/v1`。 |
| `OPENAI_MODEL` | 否 | 默认模型名，默认 `gpt-4o-mini`。 |
| `GITHUB_TOKEN` | 否 | GitHub 令牌。只发送给 `api.github.com`，用于提高搜索 API 速率上限（未认证通常 60 次/小时）。 |
| `MOCK_MODEL` | 否 | 设为 `true` 时不调用服务端模型，返回内置示例回答；远程资料抓取仍会进行。访客自带模型配置会覆盖 mock。 |
| `NEXT_PUBLIC_SITE_URL` | 否 | 站点对外地址，用于 canonical、Open Graph 与分享卡片。未设置时为 `http://localhost:3000`；生产环境应显式配置。 |
| `CHUNK_TRANSLATION` | 否 | 默认开启。设为 `false` 关闭访客侧片段译文缓存与预热；只影响中文问答的预翻译，不影响英文资料与回答本身。 |
| `TRANSLATION_PREWARM_LIMIT` | 否 | 每次预热最多新增译文的片段数，默认 50，范围 1–500。 |
| `QUERY_MODEL_TRANSLATION` | 否 | 设为 `true` 时允许用模型把问题改写成英文检索词；默认关闭，走本地词面映射。 |
| `REFERENCE_SYNC_MAX_AGE_HOURS` | 否 | 资料同步中已成功分片的复用有效期（小时），默认 24。 |

补充说明：

- `.env.example` 只列变量名与用途说明，不要提交真实密钥；`next start` 会自动加载 `.env.local`，systemd 定时任务通过 `EnvironmentFile` 注入。
- 访客可以在浏览器里保存自己的 OpenAI 兼容配置（地址、Key、模型、temperature、maxOutputTokens）。该配置存在 `localStorage`，每次提问随请求体发送，服务端不持久化。
- 远程资料检索 Agent（`lib/reference-agent.ts`）与最终回答使用同一套模型配置：访客在请求体里带了自定义配置时优先用访客的（`getModel(modelConfig)`），否则用服务端环境变量。两者都没有时 `/api/chat` 返回 503 `modelUnconfigured`。片段预翻译固定在服务端后台执行，只用服务端环境变量的 Key。
- 本地资料只命中问题词面、不足以支撑回答时，研究 Agent 会被强制触发主动检索。选段本身不设固定条数，实际注入的上下文统一由 `lib/context-budget.ts` 控制：单条证据 ≤1500 token、证据总量 ≤6000 token、历史 ≤1200 token（按字符估算：中文 1.5 token/字，其余 4 字符 1 token），超出时按相关性顺序在段落边界截断，并把原条数、截后条数、丢弃字符数写入日志与 `/api/health` 的 `contextBudget`。远端单文档在组装时 ≤6000 字符。
- 自定义模型地址必须是 `https`、公网主机，不能带账号密码、query 或 fragment；服务端会做 DNS 解析并拒绝内网/保留地址（SSRF 防护）。

## 本地启动

```bash
npm ci
cp .env.example .env.local
# 编辑 .env.local，至少填 OPENAI_API_KEY；或设 MOCK_MODEL=true
npm run dev
```

打开 http://localhost:3000 。

常用脚本：

```bash
npm run lint        # ESLint
npm run typecheck   # tsc --noEmit
npm test            # vitest run
npm run build       # 生产构建
npm start           # 启动生产构建（需先 build）
npm run sync:references  # 从各仓库拉取 README 与元数据，生成英文资料
npm run prewarm:translations  # 把英文片段预翻译成中文缓存，可重复跑、逐次补齐
```

从零部署与验收（含每步预期输出、常见失败、自检清单）见 [docs/deployment-acceptance.md](docs/deployment-acceptance.md)。

回答质量门禁：

```bash
npm run quality:gate                 # 跑一轮 26 题，输出总分与逐题结果
npm run quality:gate -- --rounds 3   # 连跑三轮看区间
```

需要 `OPENAI_API_KEY`，远端检索题建议同时提供 `GITHUB_TOKEN`。运行方式、耗时、环境变量与分数读法见 [docs/quality-gate.md](docs/quality-gate.md)。

健康检查：

```bash
curl http://localhost:3000/api/health
# {"ok":true,"referenceCount":N,"modelMode":"live|mock|unconfigured","modelTarget":{"model":"...","baseUrlHost":"...","apiKeyConfigured":true},"remoteReferences":{...},"referenceAgent":{...}}
```

## 部署

生产常驻使用用户级 systemd unit（`deploy/systemd/samuel-portal-chat.service`），开机自启靠 `systemctl --user enable` 加 `loginctl enable-linger`。验证三件套：

```bash
systemctl --user is-enabled samuel-portal-chat.service   # 期望 enabled
systemctl --user is-active  samuel-portal-chat.service   # 期望 active
journalctl --user -u samuel-portal-chat.service -n 20 --no-pager | grep BUILD_ID
```

完整步骤（构建、`.env.local`、资料同步、反向代理、验收自检）见 [docs/deployment-acceptance.md](docs/deployment-acceptance.md)，README 不再维护第二份流程。

日常更新可以交给 systemd 定时器，每约 15 分钟检查一次 `origin/main`。首次迁移到独立 release 目录并启用定时器后，也可以用 `systemctl --user start samuel-portal-update.service` 立即检查并部署。具体步骤见 [自更新手册](docs/self-update.md)。

部署相关的固定约定：

- 应用只监听 `127.0.0.1:3001`，对外请用 Nginx/Caddy 等反向代理并配置 TLS，同时覆盖 `X-Forwarded-For`。
- `content/` 是在运行时从 `process.cwd()` 读取的，unit 的 `WorkingDirectory` 必须指向仓库根目录。
- `.cache/` 需要可写（远程资料缓存）；不可写时缓存会静默降级为空操作，不影响回答但会变慢。

## 维护 `content/references`

每个 `.md` 是一个资料文档。根目录与 `generated/` 子目录一起按名称排序加载，合计最多 50 个，单文件超过 512 KB 会被跳过。`generated/` 由同步脚本写入，默认被 `.gitignore` 忽略；手工维护的资料放在根目录。

可用 frontmatter（可省略）：

```markdown
---
title: Samuel 的项目目录
url: https://github.com/SamuelCheston?tab=repositories
publishedAt: 2026-11-29
summary: 一句话摘要，参与检索
tags: 项目, 作品集, MatchCore
---
```

- 没有 `title` 时取第一个 `# 标题`，再退化为文件名。
- 正文按标题和空行切块，单块超过 1200 字符会继续拆分。
- 正文里的 Markdown 链接（`[文字](https://...)`）会被登记为**远程资料白名单**：本地资料不足时，服务器只会访问这些链接（以及由它们解析出的 GitHub README）。
- 只接受 `http`/`https` 绝对链接；相对链接不会进入白名单。
- 资料里的链接同时是给访客的探索入口；回答默认不输出引用编号或来源清单。

修改资料后无需重新构建，下一次请求会重新读取文件；更新 `/api/health` 的 `referenceCount` 可确认文档数变化。

## 内容同步与语言基线

项目清单与生态路由集中在 `content/config/projects.json`：每个项目包含仓库地址、显示名、旧名别名和生态归属，生态路由包含匹配表达式、章节名与项目列表。`lib/content-config.ts` 负责读取与校验；检索侧从这里取路由和项目名，不再在代码里硬编码。

资料以英文为源。`npm run sync:references` 按配置逐个仓库拉取 README、`docs/`、构建清单（`package.json` / `go.mod` / `Cargo.toml` 等）、`LICENSE` 和契约/API 文档，按「项目 × 主题」写入 `content/references/generated/<project>.<topic>.md`：

- 主题为 `readme`、`docs`、`build`、`license`、`api`、`stack`；每片 frontmatter 带来源 URL、`fetchedAt`、`topic` 和仓库元数据；
- `stack` 只从 `go.mod`、`package.json`、`Cargo.toml`、`pyproject.toml`、`composer.json`、`requirements.txt`、`*.csproj`、`Dockerfile` / `Containerfile` 等清单提取 Runtime / Language / Frameworks / Key dependencies / Build tooling，每项标注来源文件；清单缺失或解析失败记为 `missing`，不用同类项目推测；
- 英文正文标 `lang: en`、`status: canonical`；中文正文也收下，标 `lang: zh`、`status: needs-translation`，不丢弃；
- 待翻译分片登记在 `generated/_translation-queue.md`，回答层可以引用，但必须按访客语言转述，不得当作英文正本；队列为空时该文件显示 `Pending shards: 0`，正文为 `None pending. Every Chinese shard has an English canonical.`，表示每个中文分片都已有英文正本，别再以“本轮未同步”解释一个非零队列；
- 译文落成同目录的 `<project>.<topic>.en.md`，标 `lang: en`、`status: canonical`；同步状态把该主题记为 canonical（`file` 指向 `.en.md`），中文分片保留原文、frontmatter 改为 `status: superseded` 并记录 `canonical:`（它是译文依据，不删除）；
- 检索层只取 canonical：同一主题同时存在 `.en.md` 与 `.md` 时优先英文分片，中文分片不再进入语料；根目录资料同样适用该规则，缺译文时回落中文分片并保持 `needs-translation`，回落记录写入 `/api/health` 的 `referenceLanguage` 并打一条日志；
- 已有译文的主题不再重复拉取，避免覆盖人工正本；
- 有内容才生成；没有对应文件或清单无法解析记为 `missing`，不用同类项目推测技术栈；
- 正文清洗掉徽章、贡献指南、License / 致谢等段落；
- 单仓、单主题失败互相隔离：失败项在输出中列出，不覆盖旧分片；有失败时退出码为 1；
- 单个源文件超过 12,000 字符、或单主题超过预算（`readme` 60,000，`docs` / `api` 48,000，`build` / `license` 24,000）时，正文在句末标点处截断并追加 `[truncated: this shard is capped by the per-file reference budget; the upstream document continues]`。这是本站的分片预算，不是 GitHub 的单文件或接口限制；截断标记表示资料不完整，回答不得把截断处当作事实或补全后半句；
- 默认 24 小时内已成功的分片不重复拉取（可用 `--force` 或 `REFERENCE_SYNC_FORCE=1` 强制刷新，`REFERENCE_SYNC_MAX_AGE_HOURS` 调整有效期）；
- 状态写入 `generated/.sync-state.json`，其中 `lastSuccessAt` 是最近一次写出分片的时间，`lastFullSuccessAt` 是全部仓库无失败时最近一次成功的时间，`translationQueue` 登记待翻译分片。

生成物只写 `generated/`，不会改写根目录的人工英文正本 `portal.en.md`、`projects.en.md`、`ecosystems.en.md`、`history.en.md`、`project-further.en.md`、`welcome.en.md`；人工正本负责定位与叙事，生成物负责仓库事实，两者不互相覆盖、不重复生成。`_translation-queue.md` 是运维索引，检索语料会跳过以 `_` 开头的文件。

`generated/.gitignore` 只放行 `*.en.md`，其余生成物仍默认不提交：译文是人工维护的英文正本，不属于可随时重生成的同步产物；若把整个 `generated/` 一律忽略，这些正本会在下次清理生成物时被误删。

### 翻译流程

1. 跑 `npm run sync:references`（无 `GITHUB_TOKEN` 也能跑，GitHub 会报未认证配额告警并限流）；中文分片进入 `generated/_translation-queue.md`。
2. 逐个把分片正文忠实翻成英文，不扩写、不删事实、不合并段落；代码标识、路径、命令、仓库名、版本号原样保留。
3. 译文写成同目录 `<project>.<topic>.en.md`；下一次同步会把它认定为 canonical，把对应中文分片标为 `superseded` 并移出队列。
4. 队列清零后，`Pending shards: 0` 与 `None pending. Every Chinese shard has an English canonical.` 同时出现才算真正清空；只有其中一项不能作为完成依据。

现有 5 份手工中文资料标记为 `lang: zh`、`status: temporary`，只是过渡内容；提示词与固定 Skill 已改为“资料以英文为源，用访客语言作答”，中文回答是英文资料的翻译产物，不再新增中文原文。

### 定时执行

使用 systemd timer（`deploy/systemd/`），而不是进程内定时器或 GitHub Actions：应用已经由 systemd 常驻在 Linux 服务器上，进程内定时器会随服务重启丢失；GitHub Actions 只能改仓库，无法直接更新线上运行时内容。systemd timer 随开机恢复、支持错过的任务补跑，日志进入 journald。

```bash
sudo cp deploy/systemd/samuel-portal-reference-sync.* /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now samuel-portal-reference-sync.timer
systemctl list-timers samuel-portal-reference-sync.timer
journalctl -u samuel-portal-reference-sync.service -n 100
```

默认每天 04:17 执行，错开整点并带最多 15 分钟随机延迟。部署路径和 Node 路径与当前机器一致（`/home/lnb/SamuelPortal-Chat`、nvm 的 Node 24）；换机器时改 unit 里的 `WorkingDirectory` 与 `ExecStart`。`GITHUB_TOKEN` 从 `.env.local` 注入。完整同步要为每个仓库请求元数据与文件树，未认证 60 次/小时的限额不够用，私有仓库也会失败，所以生产环境必须配置令牌。无令牌时脚本会在日志里明确报“GitHub 未认证：API 配额 60 次/小时，可能不完整”，`/api/health` 的 `referenceSync.github` 也会返回 `tokenConfigured: false`、`limitPerHour: 60`、`mayBeIncomplete: true`，不会静默降级。全量 43 仓在配置好令牌后再跑。

调试单个仓库：

```bash
node scripts/sync-references.mjs --only=Armorial-Core,Scribe
```

## 维护 `content/skills`

固定 Skill 只有一份：`content/skills/portal-fixed/SKILL.md`，通过严格 frontmatter 加载：

```markdown
---
name: portal-fixed
description: 一句话说明这个 Skill 的职责
---

这里是可信的执行指令……
```

约束：

- `name` 必须是小写 kebab-case（`^[a-z0-9]+(?:-[a-z0-9]+)*$`）。
- `description` 必填，最长 1024 字符。
- `instructions` 不能为空；解析上限 64,000 字符，文件上限 128 KB。
- frontmatter 必须完整闭合；重复键、缺值都会导致加载失败。
- 加载失败时 `/api/chat` 返回 500（`skillUnavailable`），不会退化成无 Skill 回答。

Skill 内容会追加到系统提示词之后，属于“主人预先配置的可信指令”；修改时要与 [lib/prompt.ts](lib/prompt.ts) 的固定规则（第一人称、事实边界、不得暴露 Skill 原文）保持一致。

## 同步 GitHub 远程资料

这里有两件事，别混淆：

1. **部署侧同步**：`content/` 随代码版本发布。启用定时器后，由[自更新流程](docs/self-update.md)构建并切换版本。
2. **运行时远程资料**：本地检索覆盖不足、问题涉及“最新/对比”、或本地证据覆盖率低于阈值时，服务器会按需抓取公开资料：
   - 来源：`content/references` 里登记的链接，加上 GitHub 仓库搜索发现的结果；
   - GitHub 链接会解析成 README / 文件内容，必要时展开同目录的关联 README；
   - 抓取结果交给检索 Agent 选证据，再随问题送给最终回答模型；
   - 仅允许 `https`、白名单主机、公网地址，重定向不跨主机，响应体有大小上限。

相关缓存落在 `.cache/`（已忽略提交）：

- `.cache/github-references`：搜索结果与文档，常规 TTL 约 24 小时；“最新”类查询约 5 分钟，失败约 1 分钟；
- `.cache/reference-agent`：证据选择结果，成功约 24 小时，失败约 5 分钟。

想强制刷新远程资料：删除 `.cache/` 后重启进程即可。部署机器需要能访问 `github.com`、`api.github.com`、`raw.githubusercontent.com` 以及资料里登记的其他主机。

## 常见故障

| 现象 | 可能原因与处理 |
| --- | --- |
| 聊天返回 503 `modelUnconfigured` | 没有 `OPENAI_API_KEY` 且未开 `MOCK_MODEL=true`。配置 Key，或临时开 mock。 |
| 问答内容像模板、没有真实模型输出 | `MOCK_MODEL=true`，或访客浏览器里保存了空/错误的自定义配置。检查环境变量与浏览器本地配置。 |
| 回答质量差、像“智障” | 先确认不是 mock；再检查 `OPENAI_BASE_URL` 与 `OPENAI_MODEL` 是否指向预期模型；确认 `content/references` 有对应资料；没有 `GITHUB_TOKEN` 时 GitHub 搜索容易触顶；默认 `maxOutputTokens` 只有 1200。 |
| 429 `tooManyRequests` | 同一客户端 Key 每分钟最多 20 次。等待 `Retry-After`。反向代理未清洗 `X-Forwarded-For` 时可能误判。 |
| 503 `busy` | 同时进行中的回答达到 5 个，稍后重试。 |
| 500 `skillUnavailable` | `content/skills/portal-fixed/SKILL.md` 的 frontmatter 不合法或文件过大，按上文约束修正。 |
| 500 `referencesUnavailable` | 读取 `content/references` 出错（通常是权限或路径）。目录不存在会按空资料处理，不会报这个错。 |
| 504 `timeout` | 单次请求超过约 120 秒。检查模型服务与网络；远程抓取失败会被忽略但会拖慢。 |
| 远程资料一直为空 | 检查出网、DNS、`GITHUB_TOKEN` 是否失效；白名单链接是否写成了相对链接；必要时清理 `.cache/`。 |
| 自定义模型地址被拒绝 | 必须是 `https` 公网地址，不能是 localhost/内网/保留地址，不能带账号密码、query、fragment。这是 SSRF 防护，不是配置错误。 |
| 语言切换不生效 | 语言选择写在 Cookie（`samuel-portal-locale`）并刷新页面；Cookie 不可用时回退到浏览器语言。 |
| 缓存写不进去 | `.cache/` 不可写时缓存静默禁用，回答仍可用，只是每次重新抓取。 |

## 已知限制

以下是已发现但本次未修复的问题，按现状记录：

- **没有组件测试**：`tests/` 只覆盖 `lib/` 纯函数与路由逻辑，Vitest 使用 `node` 环境，没有页面/组件级测试。
- **限流是进程内 Map**：见 [lib/rate-limit.ts](lib/rate-limit.ts) 与 [app/api/chat/route.ts](app/api/chat/route.ts)。多进程/多实例之间不共享，重启即清零；并且客户端 Key 直接取 `x-forwarded-for`/`x-real-ip`，默认信任该头，代理未清洗时可被伪造绕过。
- **缺少 CSP**：`next.config.ts` 设置了 4 个安全头，但没有 CSP；favicon、manifest、`robots.txt` 与 Open Graph 图片已由 `app/icon.svg`、`app/manifest.ts`、`app/robots.ts`、`app/opengraph-image.tsx` 提供。
- **开发模式存在 MUI/Emotion 水合警告**：开发服务器下可观察到一次 hydration 警告，原因是 MUI 全局样式节点与客户端树顺序不一致，页面会由客户端重新生成；当前未接入 `AppRouterCacheProvider`，生产构建与功能不受影响。
- **语言 Cookie 没有 `Secure`**：见 [components/language-switcher.tsx](components/language-switcher.tsx)，只写了 `Path=/; Max-Age=...; SameSite=Lax`，HTTPS 站点上也不会带 `Secure`。
- **私有地址判断有两份实现且规则不一致**：[lib/model-config.ts](lib/model-config.ts) 的 `isPrivateAddress`/`isPrivateHostname` 覆盖 `.lan`、更多 IPv4 保留段和较完整的 IPv6 映射；[lib/remote-references.ts](lib/remote-references.ts) 内的 `isPrivateHostname` 只处理 `localhost`/`.local`/`.internal` 和少量 IPv4/IPv6 规则，两处对同一地址可能给出不同结论。

除上述条目外，其他行为以当前代码为准；本文档不描述尚未实现的能力。
