# 部署与验收

本手册对应 `main` 的 Next.js 版。文中的线上实况是 2026-12-01 的快照。Go 版使用 [Go 迁移彩排与发布手册](https://github.com/SamuelCheston/SamuelPortal-Chat/blob/go-migration/docs/go-migration-runbook.md)。

这份文档是给实际操作者用的：从空机器或空目录开始，按顺序做完就能在浏览器里访问，并在最后自检确认“不是假绿灯”。文中命令默认部署在 `/home/lnb/SamuelPortal-Chat-answer`（当前线上使用的干净检出）；换目录或端口时，按第 6 节“改目录、改端口、并行实例”的表逐项修改 unit，不止 `WorkingDirectory` / `ExecStart`。

## 0. 先确认需要什么

| 项目 | 结论 |
| --- | --- |
| 运行时 | Node.js >= 20.9（`next` 要求；本机为 v24.18.0），npm |
| 数据库 | **不需要**。没有数据库、没有迁移脚本 |
| 持久化 | 只有文件系统：`content/`（资料，随仓库走）、`.cache/`（远程资料与译文缓存，可随时删）、`.env.local`（密钥） |
| 会话数据 | 存在访客浏览器 `localStorage`，服务端不落库 |
| 常驻方式 | systemd 用户级 service（`deploy/systemd/samuel-portal-chat.service`，配合 linger 开机自启）+ systemd timer（每日资料同步，可选；**当前线上未安装**，见第 7 节） |
| 端口 | `127.0.0.1:3001`，只监听本机，对外由 Nginx/Caddy 终止 TLS（当前机器尚未运行反向代理） |
| 出网 | 运行时要访问模型接口与 `github.com` / `api.github.com` / `raw.githubusercontent.com`；资料同步同样需要 |
| 磁盘 | `node_modules` 约 0.87G，`.next` 约 0.13G，`.cache` 初始不到 1M（实测 356K，随译文与远程资料增长），`content/references/generated` 约 2.5M |

两件容易误解的事：

1. **`content/references/generated/` 的大部分分片不入库**（`.gitignore` 只放行 `*.en.md`）。新克隆的仓库只有 6 份根目录英文正本和 18 份已入库译文，`/api/health` 的 `referenceCount` 停在 24。必须跑一次资料同步，语料才完整。
2. **`npm run` 不会自动读取 `.env.local`**。`next start` 会自己加载，但 `sync:references` / `prewarm:translations` 是普通 Node 脚本，手动运行时要先 `source` 环境变量（下文给了命令）。systemd 通过 `EnvironmentFile` 注入，不受影响。

### 0.1 当前线上实况（2026-12-01 只读核对）

下面几项是直接查运行中的机器得到的，写在这里防止文档再和线上漂移；数字会变，命令可以随时复核。

| 项目 | 实测结果 | 复核命令 |
| --- | --- | --- |
| 部署目录 | `/home/lnb/SamuelPortal-Chat-answer`，是主仓的 git worktree，不是独立克隆 | `git worktree list` |
| 常驻单元 | 用户级 `samuel-portal-chat.service`；系统级没有同名 unit，PM2 未安装 | `systemctl --user status samuel-portal-chat.service` |
| 启动命令 | `node .../SamuelPortal-Chat-answer/node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 3001` | `systemctl --user show samuel-portal-chat.service -p ExecStart --value` |
| 重启语义 | `Restart=always`、`RestartSec=3`、`KillMode=control-group`、`TimeoutStopSec=30` | `systemctl --user show ... -p Restart -p KillMode` |
| 开机自启 | `enabled` + `Linger=yes` | `systemctl --user is-enabled ...`；`loginctl show-user lnb \| grep Linger` |
| 监听 | 仅 `127.0.0.1:3001`；本机没有 Nginx/Caddy 在跑，也没有 443 监听 | `ss -lntp \| grep ':3001'` |
| 代码版本 | 核对时 HEAD `723cf4f`，落后 `origin/main` **16 个提交**（远端 `cb53145`） | `git status -sb` |
| 资料同步 timer | 系统级和用户级都**未安装**；最近一次同步是手动执行 | `systemctl list-timers --all \| grep samuel` |
| 健康接口版本 | 旧版 `/api/health` 没有 `buildId`；本次起新增，首次切到 release 布局后生效 | `curl -sS http://127.0.0.1:3001/api/health` |
| sudo | 需要密码（`sudo -n` 失败），系统级 unit 无法无人值守安装/启用/重启 | `sudo -n true` |

更新流程与自更新布局见 [自更新](self-update.md)；本文第 12 节的原地更新只作为人工兜底。

## 1. 准备代码与依赖

```bash
cd /home/lnb/SamuelPortal-Chat-answer
node -v          # 期望 v20.9 及以上
git pull
npm ci
```

预期：`npm ci` 正常结束，出现 `added N packages`，没有 `EBADENGINE`。若 Node 版本过低，先升级 Node 再执行。

> `npm ci` 会删除并重建 `node_modules`，必须存在 `package-lock.json`；不要用 `npm install` 代替。
>
> 已经迁移到 release 布局的机器，不要在 `current` 里执行 `git pull` / `npm ci`；更新走 [自更新](self-update.md)。

## 2. 配置 `.env.local`

```bash
cp .env.example .env.local
chmod 600 .env.local
```

`.env.example` 已经带一行空的 `GITHUB_TOKEN=`。**不要再用 `>>` 追加令牌**，否则会有两行 `GITHUB_TOKEN`（下面“获取 GitHub 令牌”的命令已改成原地替换）。

编辑 `.env.local`。按使用方式三选一：

**A. 服务端模型（生产推荐）**

```dotenv
OPENAI_API_KEY=你的密钥
OPENAI_BASE_URL=https://你的兼容接口/v1
OPENAI_MODEL=你的模型名
GITHUB_TOKEN=你的GitHub令牌
MOCK_MODEL=false
```

研究模型负责查询改写、远端 Reference 选证、后台翻译和译文预热。`RESEARCH_OPENAI_*` 留空时继承服务端对话模型配置，可以先让两者共用原来的模型，再独立更换任一角色。

**B. 仅联调界面（不产生真实回答）**

```dotenv
MOCK_MODEL=true
```

**C. 访客自带对话模型**：访客在页面填写自己的地址和 Key，每次请求随请求体发送。访客设置用于最终回答，研究模型由服务器单独配置。研究模型不可用时，检索按后端规则选证，中文问题仍可使用已缓存的译文或原文。

| 变量 | 必填 | 默认值 | 作用 |
| --- | --- | --- | --- |
| `OPENAI_API_KEY` | 视情况 | 空 | 服务端模型密钥；`MOCK_MODEL=true` 或访客自带配置时可不填 |
| `OPENAI_BASE_URL` | 否 | `https://api.openai.com/v1` | OpenAI 兼容接口地址 |
| `OPENAI_MODEL` | 否 | `gpt-4o-mini` | 默认模型名 |
| `RESEARCH_OPENAI_API_KEY` | 视情况 | 同一端点时继承服务端 Key | 研究模型密钥。更换端点时使用该端点自己的 Key，免鉴权端点可留空 |
| `RESEARCH_OPENAI_BASE_URL` | 否 | 继承 `OPENAI_BASE_URL` | 研究模型的 OpenAI 兼容接口地址 |
| `RESEARCH_OPENAI_MODEL` | 否 | 继承 `OPENAI_MODEL` | 研究模型名 |
| `GITHUB_TOKEN` | 强烈建议 | 空 | 只发给 `api.github.com`；全量同步 43 个仓库，未认证只有 60 次/小时，会被限流且可能不完整；认证后 5000 次/小时 |
| `MOCK_MODEL` | 否 | `false` | `true` 时不调用模型，返回内置示例 |
| `CHUNK_TRANSLATION` | 否 | 开启 | `false` 关闭中文片段预翻译与预热 |
| `TRANSLATION_PREWARM_LIMIT` | 否 | `50` | 每次预热最多新增译文片段数（1–500） |
| `QUERY_MODEL_TRANSLATION` | 否 | `false` | `true` 时用模型改写检索词，默认走本地映射 |
| `REFERENCE_SYNC_MAX_AGE_HOURS` | 否 | `24` | 已成功分片的复用有效期（小时） |
| `NEXT_PUBLIC_SITE_URL` | 否 | `http://localhost:3000` | 站点对外地址，用于 canonical、Open Graph 与分享卡片；生产环境应显式配置 |

未填时的可观察结果（都能在 `/api/health` 或提问响应里看到）：

- 没有 `OPENAI_API_KEY` 且 `MOCK_MODEL` 不是 `true`：`modelMode` 为 `unconfigured`。访客也未配置对话模型时，提问返回 503 `modelUnconfigured`（见第 11 节）。
- 没有 `GITHUB_TOKEN`：`referenceSync.github.tokenConfigured` 为 `false`、`limitPerHour` 为 `60`、`mayBeIncomplete` 为 `true`；同步仍能跑，但会中途被限流，分片可能不全。
- `MOCK_MODEL=true`：`modelMode` 为 `mock`，回答是内置示例。

不打印密钥地确认变量已填：

```bash
node -e "for (const l of require('fs').readFileSync('.env.local','utf8').split('\n')) { const m=l.match(/^([A-Z0-9_]+)=(.*)$/); if(m) console.log(m[1]+'='+(m[2].trim()?'<已设置>':'<空>')); }"
```

预期：`OPENAI_API_KEY=<已设置>`、`GITHUB_TOKEN=<已设置>`、`MOCK_MODEL=<已设置>`（该命令只区分空/非空，不打印具体值）。

### 获取 GitHub 令牌

优先复用本机已登录的 `gh` 凭据，不要再手工创建：

```bash
gh auth status          # 确认已登录
TOKEN=$(gh auth token)
sed -i "s|^GITHUB_TOKEN=.*|GITHUB_TOKEN=$TOKEN|" .env.local
unset TOKEN
chmod 600 .env.local
grep -c '^GITHUB_TOKEN=' .env.local   # 期望 1（原地替换，不会出现第二行）
```

验证配额是否生效（不要打印令牌）：

```bash
T=$(grep '^GITHUB_TOKEN=' .env.local | cut -d= -f2-)
curl -sS -H "Authorization: Bearer $T" https://api.github.com/rate_limit \
  | python3 -c "import json,sys; d=json.load(sys.stdin); print(d['resources']['core']['limit'])"
```

预期输出 `5000`。未认证时是 `60`，全量同步 43 个仓库会中途被限流；`gh auth token` 不可用时（未登录），先 `gh auth login`，或在 GitHub 设置里创建只读 `public_repo` 令牌。

## 3. 生产构建

```bash
npm run build
```

预期输出（关键行）：

```
▲ Next.js 16.4.6 (Turbopack)
- Environments: .env.local
✓ Compiled successfully
  Finished TypeScript
✓ Generating static pages (9/9)

Route (app)
┌ ƒ /
├ ƒ /_not-found
├ ƒ /api/chat
├ ƒ /api/health
├ ○ /icon.svg
├ ○ /manifest.webmanifest
├ ○ /opengraph-image
├ ○ /robots.txt
└ ○ /twitter-image
```

四个应用路由（`/`、`/_not-found`、`/api/chat`、`/api/health`）是 `ƒ`（按请求渲染），正确；`○` 的 5 个是图标、manifest、OG/robots 静态资源，也正常，不要手动改。构建失败时先读第一条 TypeScript 报错；构建阶段不访问模型，所以密钥错误不会在这里暴露。

## 4. 首轮资料同步（必须）

`content/references/generated/` 的 readme/docs/build/license/api/stack 分片不入库，新机器必须自己拉一次：

```bash
cd /home/lnb/SamuelPortal-Chat-answer
set -a; . ./.env.local; set +a
npm run sync:references
```

预期日志：

```
[时间戳] reference sync start: 43 projects, topics=readme,docs,build,license,api,stack (authenticated)
[时间戳] translation queue: N pending -> content/references/generated/_translation-queue.md
[时间戳] reference sync done: N shards ok, N missing, N needs-translation, 2 failed, lastSuccessAt=..., lastFullSuccessAt=...
[时间戳] translation prewarm: started in background -> .cache/translation-prewarm.log
```

- 出现 `(authenticated)` 表示令牌已生效；出现 `WARN GitHub 未认证` 说明环境变量没加载或令牌为空，同步结果可能不完整。
- `missing` 是仓库本来没有该类文件，属正常；`failed` 才会让退出码为 1。
- **新机器第一次同步一定以退出码 1 结束**，因为第 13 节那两个已知 FAIL。这是预期结果，不是部署失败：成功标准是 `reference sync done: 185 shards ok, ..., 2 failed`，且 failed 列表恰好是 `HRPAuth-Legacy/readme` 和 `SamuelPortal-Classic/readme`。用 `set -e` 的脚本要显式忽略这个退出码，例如 `npm run sync:references || true`，再按上面的成功标准核对。
- 单个仓库调试：`node scripts/sync-references.mjs --only=Armorial-Core,Scribe`。
- 强制刷新：`REFERENCE_SYNC_FORCE=1 npm run sync:references`。

同步完成后，`/api/health` 的 `referenceSync.status` 应为 `ran`，`referenceCount` 会从 24 升到 89（6 份根目录正本 + 44 份生成分片 + 36 份 stack + 3 份固定身份文件；检索侧最多加载 50 份非 stack 文档，所以不是分片总数）。同步后**不需要重启应用**：`/api/health` 每次请求都重新读盘，实测增删一个 stack 分片后 `referenceCount` 立即变化。

## 5. 译文预热（可选，推荐）

中文问答会把英文片段预翻译成中文并写入 `.cache/chunk-translations/`。同步结束会自动在后台预热一次，也可以手动补齐：

```bash
set -a; . ./.env.local; set +a
npm run prewarm:translations
```

预期日志：

```
[prewarm-translations] start: N canonical chunks, limit 50, model <模型名>
[prewarm-translations] done: considered=N cached=N translated=N failed=0 calls=N avgMs=N hitRate=...
```

- 每次最多新增 50 条，反复执行直到 `translated=0` 即可补齐；缓存上限 2000 条，自动淘汰旧条目。单条约 10 秒，一轮 50 条约 8–10 分钟，属正常，不是卡死。
- 同步触发的后台预热要跑几分钟；刚同步完查 `/api/health` 时 `translationCache.prewarm` 可能仍是 `null`，等 `.cache/translation-prewarm.log` 出现 `done` 行再查第 9 节第 6 项。
- 偶发 `failed=1`（`fetch failed` 或超时）是模型侧单条请求失败，脚本仍以 0 退出；重跑一次即可，与部署无关。
- `MOCK_MODEL=true`、`CHUNK_TRANSLATION=false` 或研究模型未配置时，脚本会打印 `skipped` 并正常退出。
- 首次中文提问遇到缓存未命中时使用英文原文。在线翻译每个进程一次处理一条，选证或查询改写进行时暂停启动新的翻译。预热脚本是独立进程，逐条发送请求。

## 6. 启动服务

先用前台进程确认构建和配置没问题（可选），确认后停掉，再交给 systemd 常驻。

```bash
npm start -- --hostname 127.0.0.1 --port 3001
```

预期：

```
▲ Next.js 16.4.6
- Local:    http://127.0.0.1:3001
✓ Ready in ...ms
```

另开终端验证后按 `Ctrl+C`：

```bash
curl -sS http://127.0.0.1:3001/api/health | head -c 300
```

### 用 systemd 用户级 service 常驻

**为什么是用户级而不是系统级**：3001 高于 1024，不需要 root 绑定端口；这台机器没有免密 sudo，系统级 unit 的安装、`enable`、重启每次都要人工输密码，无法自动化。用户级 unit 以 `lnb` 身份运行，和仓库文件、`.env.local`、`.cache` 的属主一致，也不会出现 root 写坏生成物的问题。

> 这台机器如果已经有线上 `samuel-portal-chat.service` 在跑，**不要直接执行下面的 `cp`**（会覆盖线上 unit）。先跳到“改目录、改端口、并行实例”，用另一个 unit 名和端口部署。

```bash
mkdir -p ~/.config/systemd/user
cp deploy/systemd/samuel-portal-chat.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now samuel-portal-chat.service
loginctl enable-linger lnb
for i in $(seq 1 30); do curl -sS -o /dev/null http://127.0.0.1:3001/api/health 2>/dev/null && break; sleep 1; done
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3001/api/health
```

`deploy/systemd/samuel-portal-chat.service` 就是线上实际运行的那份：工作目录 `/home/lnb/SamuelPortal-Chat-answer`、`ConditionPathExists=.next/BUILD_ID`、`EnvironmentFile=.env.local`、`ExecStart` 用绝对路径 Node、`Restart=always`。换目录、换端口或换 Node 版本时，按下一节的表改 unit 再安装。

#### 改目录、改端口、并行实例

unit 里写死了部署目录和端口，先看会命中哪些行：

```bash
grep -n 'SamuelPortal-Chat-answer\|--port' deploy/systemd/samuel-portal-chat.service
```

换部署目录时，**6 处**都要指向新目录：

| 字段 | 说明 |
| --- | --- |
| `Documentation=` | 新目录下的文档路径（仅展示用） |
| `ConditionPathExists=` | **新目录**的 `.next/BUILD_ID` |
| `WorkingDirectory=` | 新目录 |
| `EnvironmentFile=` | 新目录的 `.env.local` |
| `ExecStart=` 里的 Node 脚本路径 | 新目录的 `node_modules/next/dist/bin/next` |
| `--port` | 换端口时一起改 |

漏掉 `ConditionPathExists` 最危险：它仍指向旧目录时，旧目录只要有 `BUILD_ID`，service 会照常启动并运行旧代码，`is-active` 和 `/api/health` 都正常，你看不出来部署错了。

一次生成到用户 unit（不动仓库里的模板，避免 `git pull` 冲突）：

```bash
DIR=/tmp/portal-rehearsal-1
PORT=3101
mkdir -p ~/.config/systemd/user
sed -e "s|/home/lnb/SamuelPortal-Chat-answer|$DIR|g" \
    -e "s|--port 3001|--port $PORT|g" \
    deploy/systemd/samuel-portal-chat.service > ~/.config/systemd/user/samuel-portal-chat.service
grep -n 'WorkingDirectory\|ConditionPathExists\|EnvironmentFile\|ExecStart' ~/.config/systemd/user/samuel-portal-chat.service
```

端口还要同步改：第 8 节 Nginx 的 `proxy_pass`；以及脚本、监控、书签里的所有 `curl ...:3001`。仓库里的 `ecosystem.config.cjs` 是早期 PM2 的遗留配置，当前线上不使用，换端口时不用改它。`NEXT_PUBLIC_SITE_URL` 是站点对外域名，不含内部端口，不用改。

同一台机器上已有线上实例在跑时，演练/灰度实例**不要覆盖线上 unit**，用另一个名字和端口：

```bash
UNIT=portal-rehearsal
DIR=/tmp/portal-rehearsal-1
PORT=3101
sed -e "s|/home/lnb/SamuelPortal-Chat-answer|$DIR|g" \
    -e "s|--port 3001|--port $PORT|g" \
    deploy/systemd/samuel-portal-chat.service > ~/.config/systemd/user/$UNIT.service
systemctl --user daemon-reload
systemctl --user enable --now $UNIT.service
systemctl --user is-active $UNIT.service
for i in $(seq 1 30); do curl -sS -o /dev/null "http://127.0.0.1:$PORT/api/health" 2>/dev/null && break; sleep 1; done
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:$PORT/api/health
```

`enable --now` 返回时进程常常还没开始监听，紧跟着 curl 会得到 `Failed to connect`（curl 退出码 7）；上面的循环等到健康接口可连再判断，别把这一两秒当成启动失败。

两个实例的目录、端口、unit 名必须都不同；之后所有 `systemctl` / `journalctl` 命令都要带对应的 unit 名，别把演练实例当成线上。

**开机自启靠两件事**：

- `systemctl --user enable` 生成 `~/.config/systemd/user/default.target.wants/samuel-portal-chat.service` 软链；
- `loginctl enable-linger lnb` 让该用户的 systemd 实例在无人登录时也启动，`Linger=yes` 是记住的状态。

两者缺一，机器重启后进程都不会自己起来。

### 验证受管状态

```bash
systemctl --user is-enabled samuel-portal-chat.service   # 期望 enabled
systemctl --user is-active  samuel-portal-chat.service   # 期望 active
loginctl show-user lnb | grep Linger                     # 期望 Linger=yes
cat .next/BUILD_ID; echo                                 # 当前构建标识（文件本身不带换行）
systemctl --user restart samuel-portal-chat.service      # 让本次启动写进 journal
sleep 2
journalctl --user -u samuel-portal-chat.service --since '-2min' --no-pager | grep 'starting BUILD_ID'
```

journal 里应有 `starting BUILD_ID=<与 .next/BUILD_ID 相同>`。实测 `enable --now` 的第一次启动可能没有这行（重启后才有），所以这条 restart 是必做步骤，不是可选项。

模拟崩溃，确认 `Restart=always` 生效（3 秒内拉起）：

```bash
OLD=$(systemctl --user show samuel-portal-chat.service -p MainPID --value)
kill -9 "$OLD"
sleep 5
systemctl --user is-active samuel-portal-chat.service    # 期望 active
systemctl --user show samuel-portal-chat.service -p MainPID -p NRestarts --value
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3001/api/health
```

预期：PID 变化、`NRestarts` 增加、健康接口恢复 200。

注意：

- **部署前必须先 `npm run build`**，没有 `.next/BUILD_ID` 时 unit 会直接判定条件不满足而不启动。
- 进程只监听 `127.0.0.1:3001`，不要在公网直接暴露 3001。
- 这个 service 只负责应用进程；资料同步仍是第 7 步的 timer。

## 7. 每日资料同步（可选）

这一步需要人工输入 `sudo` 密码（本机没有免密 sudo）；不装 timer 不影响上线。核对时这台机器**尚未安装**该 timer（系统级和用户级都没有），最近一次资料同步是手动执行的，因此语料不会每日自动更新。

```bash
sudo cp deploy/systemd/samuel-portal-reference-sync.* /etc/systemd/system/
# 若 Node 路径不是 /home/lnb/.nvm/versions/node/v24.18.0/bin/node，先改 ExecStart
sudo systemctl daemon-reload
sudo systemctl enable --now samuel-portal-reference-sync.timer
systemctl list-timers samuel-portal-reference-sync.timer
```

**如果这两行指向的不是你的线上目录，说明装错了**：定时任务会去同步另一份代码，线上语料永远不更新，而且表面一切正常。仓库里的 unit 应与本文档默认的 `/home/lnb/SamuelPortal-Chat-answer`（第 0 节）一致；`npm test` 里的 `tests/deploy-units.test.ts` 会核对 `deploy/systemd/*.service` 的 `WorkingDirectory`、`EnvironmentFile`、`ExecStart` 和 `ConditionPathExists` 是否都落在该目录内。部署到其它目录时，unit 和本文档的默认目录要一起改，否则这条检查会红。安装前后都核对：

```bash
grep -n 'WorkingDirectory\|EnvironmentFile\|ConditionPathExists\|ExecStart' deploy/systemd/samuel-portal-reference-sync.service
```

立刻跑一次验证，不用等到凌晨：

```bash
sudo systemctl start samuel-portal-reference-sync.service
journalctl -u samuel-portal-reference-sync.service -n 100
```

预期：日志结构与第 4 步一致；timer 显示下次执行时间（默认每天 04:17，带最多 15 分钟随机延迟）。

unit 已固定 `User=lnb`，必须与运行应用 service 的用户一致，否则生成物和 `.cache` 会变成 root 所有，应用写不进译文缓存。换机器或换目录时同时修改 `WorkingDirectory`、`EnvironmentFile`、`ExecStart` 和 `User/Group`。

## 8. 反向代理与 TLS

应用本身不处理 TLS。Nginx 示例：

```nginx
server {
  listen 443 ssl http2;
  server_name portal.example.com;

  ssl_certificate     /etc/letsencrypt/live/portal.example.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/portal.example.com/privkey.pem;

  location / {
    proxy_pass http://127.0.0.1:3001;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    # 覆盖而不是追加：应用直接信任该头，追加会保留客户端伪造的值
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;          # 回答是 SSE 流式输出，必须关闭缓冲
    proxy_read_timeout 180s;
  }
}
```

- `proxy_buffering off` 不加的话，回答会等全部生成完才一次性出现，看起来像卡住。
- 限流直接信任 `X-Forwarded-For` 第一个值，所以代理必须**覆盖**该头（上面用 `$remote_addr`），不能追加，否则客户端可以伪造来源绕过限流。若前面还有 CDN，用 `real_ip` 模块把 CDN 出口地址设为可信来源。
- 同样是 HTTPS 部署，语言 Cookie 目前没有 `Secure` 标记，属已知限制，不影响使用。

## 9. 验收自检清单

逐条做完，全部符合才算部署成功。

| # | 检查 | 命令 | 通过标准 |
| --- | --- | --- | --- |
| 1 | 进程在线 | `systemctl --user is-active samuel-portal-chat.service` | 输出 `active`；`is-enabled` 为 `enabled` |
| 2 | 健康接口 | `curl -sS -w '\n%{http_code}\n' http://127.0.0.1:3001/api/health` | HTTP 200，`"ok":true` |
| 3 | 模型模式 | 读第 2 步输出 | `modelMode` 为 `live`（或有意设置的 `mock`）；`modelTarget` 与 `researchModelTarget` 分别显示预期的对话、研究模型和端点 |
| 4 | 语料数量 | 同上 | `referenceCount` 全量同步后为 89（≥80）；只有 24 说明没跑同步 |
| 5 | 同步状态 | 同上 | `referenceSync.status` 为 `ran`，`lastSuccessAt` 非 null，`github.tokenConfigured` 为 `true`，`translationPending` 为 0；若为 1 且是 `HASkinLib/docs`，属正常（见第 13 节最后一小节） |
| 6 | 译文缓存 | 同上 | `translationCache.enabled` 为 `true`；预热跑过后 `translationCache.prewarm` 不为 null |
| 7 | 页面可访问 | `curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3001/` | 200 |
| 8 | 真实提问 | 见下方 curl | 200 + `text/event-stream`，有 `text-delta` 内容 |
| 9 | 反向代理 | `curl -sS -o /dev/null -w '%{http_code}\n' https://portal.example.com/api/health` | 200 |
| 10 | 日志干净 | `journalctl --user -u samuel-portal-chat.service -n 50 --no-pager` | 没有反复出现的 500 / `skillUnavailable` / `referencesUnavailable` |
| 11 | 版本一致 | `cat .next/BUILD_ID` 与 journal 里的 `starting BUILD_ID=` 对比（第 6 节已先 restart 一次）；新版也可以直接看 `/api/health` 的 `buildId` | 三者完全相同 |

`buildId` 是本次新增字段，老版本没有；自更新/回滚靠它确认线上版本，不用再翻 journal。

第 2 步的响应结构（字段名以代码为准，值为示例）：

```json
{
  "ok": true,
  "buildId": "Lh-Alv6UQqvBohFCXAaN8",
  "referenceCount": 89,
  "modelMode": "live",
  "modelTarget": { "mode": "live", "model": "gpt-4o-mini", "baseUrlHost": "api.openai.com", "apiKeyConfigured": true },
  "remoteReferences": {
    "outcome": "never",
    "lastAttemptAt": null,
    "chunks": 0,
    "failures": 0,
    "consecutiveFailures": 0,
    "lastError": null,
    "searches": 0,
    "contentChars": 0,
    "githubTokenConfigured": true
  },
  "referenceSync": {
    "status": "ran",
    "runningSince": null,
    "lastRunAt": "2026-11-30T11:30:50.885Z",
    "lastSuccessAt": "2026-11-30T11:30:50.885Z",
    "lastFullSuccessAt": null,
    "translationPending": 0,
    "github": { "tokenConfigured": true, "limitPerHour": 5000, "mayBeIncomplete": false, "lastRunAuthenticated": true },
    "warnings": []
  },
  "referenceAgent": { "invocations": 0, "lastRunAt": null, "last": null, "totalSelectedChunks": 0, "totalSelectedChars": 0, "maxSelectedChunks": 0, "maxSelectedChars": 0 },
  "contextBudget": { "events": 0, "lastAt": null, "last": null, "totalDroppedChars": 0, "maxDroppedChars": 0 },
  "referenceLanguage": { "rootDocuments": 6, "englishRootDocuments": 6, "chineseFallbacks": [] },
  "queryRouting": { "total": 0, "mapped": 0, "model": 0, "fallback": 0, "lastAt": null, "lastSource": null, "lastMatched": [], "modelTranslationEnabled": false },
  "translationCache": {
    "enabled": true, "hits": 0, "misses": 0, "writes": 0, "failures": 0, "inFlight": 0,
    "prewarm": null
  }
}
```

字段含义与排查方向：

- `remoteReferences.outcome`：`never` 表示还没触发过远程检索（正常）；另有 `ok` / `empty` / `filtered` / `exhausted` / `degraded` / `failed`，非 `ok` 时看 `lastError` 与 `consecutiveFailures`。
- `referenceSync.status` / `referenceSync.runningSince`：`ran` 为正常；`interrupted` 表示上次同步没跑到收尾，处理见 10.1。
- `referenceSync.github.mayBeIncomplete`：`true` 表示语料可能不全——没有令牌，或存在未完成的同步标记（见 10.1）。
- `referenceLanguage.chineseFallbacks`：非空表示有中文分片缺英文正本，会回落到中文，属内容维护问题，不影响运行。
- `contextBudget` / `queryRouting` / `referenceAgent`：运行期计量，刚启动全为 0 是正常的。

真实提问验证（SSE，最长约 120 秒）：

```bash
curl -N -sS http://127.0.0.1:3001/api/chat \
  -H 'Content-Type: application/json' \
  -d '{"messages":[{"id":"m1","role":"user","parts":[{"type":"text","text":"介绍一下你自己"}]}]}'
```

预期：先出现 `data: {"type":"start",...}`，随后是 `reasoning-delta` / `text-delta` 流。若立刻返回 `{"error":"..."}`，按错误码查下一节。

## 10. 错误路径与降级行为（近期变更）

这一节描述的四条都是设计内的降级，不是服务故障。先按这里判断，不要直接重启或回滚。

### 10.1 `/api/health` 出现 `referenceSync.status = interrupted`

含义：资料同步进程没有跑到收尾就被中断（被 `kill`、OOM、机器重启）。同步开始时脚本会写 `content/references/generated/.sync-running.json`，正常跑完才删除；文件还在，接口就返回：

```json
"referenceSync": {
  "status": "interrupted",
  "runningSince": "2026-12-01T03:10:00.000Z",
  "github": { "tokenConfigured": true, "limitPerHour": 5000, "mayBeIncomplete": true }
}
```

- `runningSince` 是那次同步写入的开始时间；文件存在但内容不可解析时显示 `unknown`。
- 与 `mayBeIncomplete` 的关系：`mayBeIncomplete` 在“没有令牌”或“存在未完成标记”任一成立时为 `true`。所以 `interrupted` 必然带 `mayBeIncomplete: true`，即使 `tokenConfigured` 是 `true`。前者只是“语料可能不全”的粗粒度标记，`status = interrupted` 才指出具体原因是上次没跑完。
- `status` 只有三个值：`ran`（有状态文件且无未完成标记）、`not-run`（从没跑过）、`interrupted`（未完成标记存在）。
- 同步跑完但有 `failed` 主题时，标记会被删除，`status` 仍是 `ran`。所以 `interrupted` 不等于“同步有失败”，而是“根本没跑到收尾”。

恢复：重跑一次同步，正常结束会自动删掉标记。

```bash
cd /home/lnb/SamuelPortal-Chat-answer
set -a; . ./.env.local; set +a
npm run sync:references
```

跑完复查：

```bash
curl -sS http://127.0.0.1:3001/api/health \
  | python3 -c "import json,sys; s=json.load(sys.stdin)['referenceSync']; print(s['status'], s['runningSince'], s['github']['mayBeIncomplete'])"
```

期望输出 `ran None False`（已配置令牌时）。如果确认分片完整、只想清掉残留标记，也可以直接删文件（不会补齐缺失分片）：

```bash
rm content/references/generated/.sync-running.json
```

### 10.2 GitHub 配额打满：快速失败并降级，不是故障

`lib/remote-references.ts` 的 GitHub 客户端已关闭 Octokit 的“等到 reset 再重试”：遇到 403（`x-ratelimit-remaining: 0`）或二级限流会立即失败，不再卡住几十秒。表现是：

- 单次提问仍会返回本地语料与白名单资料的答案；
- `/api/health` 的 `remoteReferences.outcome` 变为 `degraded` 或 `failed`，`lastError` 记录 403 / rate limit，`consecutiveFailures` 递增；
- 页面顶部的状态标签显示“部分在线资料暂不可用”（`Health.remoteDegraded`）。

处理：不需要重启。先确认令牌与剩余配额（匿名 60 次/小时，认证 5000 次/小时）：

```bash
cd /home/lnb/SamuelPortal-Chat-answer
T=$(grep '^GITHUB_TOKEN=' .env.local | cut -d= -f2-)
curl -sS -H "Authorization: Bearer $T" https://api.github.com/rate_limit \
  | python3 -c "import json,sys; c=json.load(sys.stdin)['resources']['core']; print(c['remaining'], c['reset'])"
```

配额窗口重置后，下一次提问会自动恢复远程资料，无需操作。只有 `remaining` 长期很低且 `referenceSync.github.tokenConfigured` 为 `false` 时，才按第 2 节补 `GITHUB_TOKEN`。

### 10.3 空回答不再无限转圈；错误提示最多等约 20 秒

模型返回空文本时，页面显示“模型没有返回内容。可以点重试再问一次。”，不再一直转圈，也不会播报“回答已完成”。真正的请求失败仍会显示错误提示“回答失败，请稍后重试。”，但它要等 SDK 重试结束：

- 最终回答在 `lib/chat-response.ts` 的 `streamText(...)` 里发起，没有设置 `maxRetries`，SDK 默认 `maxRetries: 2`，即共 3 次尝试，两次重试之间固定等待 2 秒和 4 秒；
- 每次尝试本身还要耗时，故障注入实测从发起到出现错误提示约 20 秒。

如果觉得 20 秒不可接受，在 `lib/chat-response.ts` 的 `streamText({ ... })` 里加 `maxRetries: 0`，只尝试一次，错误提示会尽快出现；代价是模型接口的瞬时 5xx / 网络抖动不再自动重试，用户看到错误的概率变高。折中是 `maxRetries: 1`，最多重试一次，等待约减半。检索 Agent 不受这个参数影响，它在 `lib/reference-agent.ts` 里已单独设为 `maxRetries: 1`。

### 10.4 新增的发送锁只在单个标签页内生效

`lib/send-gate.ts` 的 `createSendGate()` 是页面内的同步布尔锁，由 `components/chat-portal.tsx` 的 `useRef` 持有；不写 `localStorage`、不走服务端、没有跨标签页通信。结论：

- **多标签页不会互相干扰**：每个标签页各有自己的锁，一个标签页正在生成回答时，另一个标签页仍可正常提问；
- 它防的是同一标签页里同一瞬间的两次提交（例如连按回车或连点发送）；
- 跨标签页、跨设备真正生效的是服务端限制：同一客户端 IP 每分钟 20 次（超出返回 `429 tooManyRequests`），全局同时最多 5 个回答（超出返回 `503 busy`）。

如果运维看到“同一个人发了两个请求”，先确认是不是开了两个标签页；这是预期行为，不是发送锁失效。

## 11. 常见失败与处理

### 服务起不来时的排查顺序

1. `systemctl --user status samuel-portal-chat.service --no-pager -l`：看 `Active:` 与最后一条错误。
2. `journalctl --user -u samuel-portal-chat.service -n 50 --no-pager`，对照这几种实际会出现的行：
   - `skipped, unmet condition check ConditionPathExists=<路径>`：`<路径>` 下没有 `.next/BUILD_ID`，或 unit 指向了旧目录 → 到 `WorkingDirectory` 执行 `npm run build`，并核对 unit 路径（见第 6 节）。此时 `systemctl --user is-active` 返回 `failed`，应用日志一条都没有。
   - `Error: listen EADDRINUSE: address already in use 127.0.0.1:<端口>`：端口被占，见本节“端口被占用”。
   - `Cannot find module .../.next/...`：构建目录被删或与 `WorkingDirectory` 不一致 → 重新 `npm run build`。
   - 完全没有应用日志且状态 `inactive (dead)`：确认 `ConditionPathExists` 与 `WorkingDirectory` 都存在，然后 `systemctl --user daemon-reload` 再 `start`。
3. `cat <WorkingDirectory>/.next/BUILD_ID`：文件存在且与 journal 的 `starting BUILD_ID=` 一致（首次启动可能需要 restart 一次，见第 6 节）。
4. `curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:<端口>/api/health`：进程在但接口不对，再查 `.env.local` 与模型配置。

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| `next start` 报找不到 `.next` / 生产构建 | 没执行 `npm run build`，或构建目录被清 | 重新 `npm run build` 后 `systemctl --user restart samuel-portal-chat.service` |
| `npm ci` 报 `EBADENGINE` | Node < 20.9 | 升级 Node |
| 启动报 `EADDRINUSE` | 端口被占用 | `ss -lntp \| grep ':3001'` 找占用进程；见本节“端口被占用” |
| 浏览器打不开公网域名，502 | 后端没起或代理端口不符 | `systemctl --user is-active samuel-portal-chat.service`、`curl 127.0.0.1:3001/api/health` 对照 |
| 聊天返回 503 `modelUnconfigured` | 没有 `OPENAI_API_KEY` 且没开 `MOCK_MODEL` | 填 Key 或临时开 mock，重启进程 |
| 回答像模板 | `MOCK_MODEL=true`，或访客浏览器里存了错误的自定义配置 | 检查 `.env.local` 与页面模型设置 |
| 回答一次性刷出、不是逐字 | 代理开了缓冲 | Nginx `proxy_buffering off` |
| 429 `tooManyRequests` | 同一客户端 IP 每分钟超过 20 次；或代理没清洗 `X-Forwarded-For` | 等待 `Retry-After`；检查代理头 |
| 503 `busy` | 同时进行中的回答达到 5 个 | 稍后重试 |
| 500 `skillUnavailable` | `content/skills/portal-fixed/SKILL.md` frontmatter 不合法或文件过大 | 按 README 的 Skill 约束修正，不改代码 |
| 500 `referencesUnavailable` | 读 `content/references` 权限或路径错误 | 确认运行用户对仓库目录可读；目录不存在会被当作空语料 |
| 504 `timeout` | 单请求超过约 120 秒 | 检查模型接口与网络；远程抓取失败会拖慢 |
| `referenceCount` 只有 24 | 没跑资料同步 | 按第 4 步执行，注意先 `source .env.local` |
| 同步日志出现 `WARN GitHub 未认证` | `GITHUB_TOKEN` 没进环境变量 | 手动运行时先 `set -a; . ./.env.local; set +a`；timer 检查 `EnvironmentFile` |
| 同步大量 `failed` / 401 / 403 | 令牌失效、私有仓无权限、网络不通 | 换令牌、确认仓库权限、核对出网 |
| `referenceSync.status` 一直 `not-run` | 从没成功写出分片 | 跑同步并查看 stderr 的 `FAIL` 行 |
| `referenceSync.status` 为 `interrupted` | 上次同步没跑到收尾，`.sync-running.json` 残留 | 按 10.1 重跑 `npm run sync:references`；确认分片完整后可删残留标记 |
| 页面提示“部分在线资料暂不可用” / `remoteReferences.outcome` 为 `degraded` 或 `failed` | GitHub 配额打满或限流，已快速降级 | 按 10.2 查配额；窗口重置后自动恢复，不是故障 |
| 中文问答没变快 | 预热未完成或 `.cache` 不可写 | 重复 `npm run prewarm:translations`；确认运行用户可写 `.cache/` |
| 远程资料一直为空 | 出网/DNS/令牌问题，或资料里的链接是相对路径 | 检查网络与白名单，必要时 `rm -rf .cache` 后 `systemctl --user restart samuel-portal-chat.service` |
| 访客自定义模型地址被拒绝 | 非 `https`、内网/保留地址、带账号密码或 query | 这是 SSRF 防护，换公网 HTTPS 地址 |

### 端口被占用

`npm start` 会直接报：

```
⨯ Failed to start server
Error: listen EADDRINUSE: address already in use 127.0.0.1:3001
```

先确认占用者：

```bash
ss -lntp | grep ':3001'
systemctl --user status samuel-portal-chat.service --no-pager | head -5
```

如果占用的是本服务的另一个实例（常见于手动 `npm start` 没退、又开了 systemd），停掉多余的那个。如果确实要换端口，按第 6 节的表改 unit 的 `--port`，并同步改 Nginx `proxy_pass` 和所有 `curl`，然后：

```bash
systemctl --user daemon-reload
systemctl --user restart samuel-portal-chat.service
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:<新端口>/api/health
```

## 12. 更新、回滚与日常运维

### 12.1 原地更新只是人工兜底，不是推荐流程

下面这组命令在**正在运行的目录里原地执行**，只在维护窗口里人工兜底时使用：

```bash
cd /home/lnb/SamuelPortal-Chat-answer
git pull
npm ci
npm run build
systemctl --user restart samuel-portal-chat.service
curl -sS http://127.0.0.1:3001/api/health | head -c 200
```

风险：

- `npm ci` 先删 `node_modules`、`npm run build` 原地覆盖 `.next`，运行中的进程会读到半截产物，期间请求可能 500；
- unit 的 `ConditionPathExists=.next/BUILD_ID` 让「构建失败或先删目录再 restart」直接变成服务起不来；
- `KillMode=control-group` 会终止 service cgroup 内的所有子进程，在应用进程里发起 restart 会把自己一起杀掉。

**推荐流程见 [自更新](self-update.md)**：新 release 目录内安装依赖并构建 → 校验 `.next/BUILD_ID` → 原子切换 `current` 软链 → 重启 → 健康检查（`ok`、`referenceCount`、`modelMode`、`buildId`）→ 失败自动切回上一版。定时器每 15 分钟跟随 `main`，更新成功后顺带跑资料同步。

### 12.2 回滚

```bash
cd /home/lnb/SamuelPortal-Chat-answer
node scripts/self-update.mjs --rollback
```

原地回滚（检出上一个可用 commit，重复 `npm ci` → `npm run build` → `systemctl --user restart`）仍然受 12.1 的风险约束，只在没有 release 布局时使用。

### 12.3 日常

```bash
journalctl --user -u samuel-portal-chat.service -f           # 应用日志
journalctl --user -u samuel-portal-update.service -n 100     # 自更新日志（装了 timer 才有）
journalctl -u samuel-portal-reference-sync.service -n 100    # 同步日志（timer 未安装时没有输出）
tail -n 50 .cache/translation-prewarm.log                    # 预热日志
rm -rf /home/lnb/portal/shared/cache && systemctl --user restart samuel-portal-chat.service   # 强制刷新远程资料与译文缓存
```

安全边界：

- `.env.local` 权限 `600`，绝不提交；`.gitignore` 已忽略。迁移到 release 布局后真实文件在 `/home/lnb/portal/shared/env.local`。
- 只监听 `127.0.0.1`，公网入口只走反向代理。
- 限流是进程内 Map：重启清零、多实例不共享；代理头未清洗时可能被绕过。
- 访客自带模型配置只存在其浏览器 `localStorage`，服务端不持久化。

## 13. 已知问题

### 两个同步分片会稳定 FAIL

```
FAIL HRPAuth-Legacy/readme: readme body empty after cleaning (no shard written)
FAIL SamuelPortal-Classic/readme: readme body empty after cleaning (no shard written)
```

这是**内容问题，不是权限或令牌问题**：两个仓库的 README 只有图片和徽章，清洗后没有可检索正文，脚本按约定不写空分片。由此导致：

- `referenceSync.lastFullSuccessAt` 会一直是 `null`；
- `referenceSync.status` 仍是 `ran`，`lastSuccessAt` 正常，其余 185 个分片成功；
- 不要去查 `GITHUB_TOKEN`、API 配额或仓库权限。

要消除只能改同步脚本的空正文判定，或在对应仓库补上可清洗的正文，不属于部署故障。

### 预热未完成时 `translationPending` 非 0

初次同步后 `translationPending` 为 1（当前是 `HASkinLib/docs`）。这个数字是**上次同步写入 `.sync-state.json` 的快照**（`lib/reference-sync-status.ts` 直接取 `translationQueue.length`），预热不会改写它；只有该分片在后续同步中被整篇翻译出 `.en.md` 后，下一次同步才会把队列刷新为 0。实测跑完预热后仍显示 1，属正常，不要等它变 0 才上线。
