# 部署与验收

这份文档是给实际操作者用的：从空机器或空目录开始，按顺序做完就能在浏览器里访问，并在最后自检确认“不是假绿灯”。文中命令默认部署在 `/home/lnb/SamuelPortal-Chat`；换路径时替换该前缀即可。

## 0. 先确认需要什么

| 项目 | 结论 |
| --- | --- |
| 运行时 | Node.js >= 20.9（`next` 要求；本机为 v24.18.0），npm |
| 数据库 | **不需要**。没有数据库、没有迁移脚本 |
| 持久化 | 只有文件系统：`content/`（资料，随仓库走）、`.cache/`（远程资料与译文缓存，可随时删）、`.env.local`（密钥） |
| 会话数据 | 存在访客浏览器 `localStorage`，服务端不落库 |
| 常驻方式 | PM2（进程）+ systemd timer（每日资料同步，可选） |
| 端口 | `127.0.0.1:3001`，只监听本机，对外由 Nginx/Caddy 终止 TLS |
| 出网 | 运行时要访问模型接口与 `github.com` / `api.github.com` / `raw.githubusercontent.com`；资料同步同样需要 |
| 磁盘 | `node_modules` 约 0.9G，`.next` 约 0.6G，`.cache` 会随远程资料增长（当前约 25M） |

两件容易误解的事：

1. **`content/references/generated/` 的大部分分片不入库**（`.gitignore` 只放行 `*.en.md`）。新克隆的仓库只有 6 份根目录英文正本和 19 份已入库译文，`/api/health` 的 `referenceCount` 会停在约 25。必须跑一次资料同步，语料才完整。
2. **`npm run` 不会自动读取 `.env.local`**。`next start` 会自己加载，但 `sync:references` / `prewarm:translations` 是普通 Node 脚本，手动运行时要先 `source` 环境变量（下文给了命令）。systemd 通过 `EnvironmentFile` 注入，不受影响。

## 1. 准备代码与依赖

```bash
cd /home/lnb/SamuelPortal-Chat
node -v          # 期望 v20.9 及以上
git pull
npm ci
```

预期：`npm ci` 正常结束，出现 `added N packages`，没有 `EBADENGINE`。若 Node 版本过低，先升级 Node 再执行。

> `npm ci` 会删除并重建 `node_modules`，必须存在 `package-lock.json`；不要用 `npm install` 代替。

## 2. 配置 `.env.local`

```bash
cp .env.example .env.local
chmod 600 .env.local
```

编辑 `.env.local`。按使用方式三选一：

**A. 服务端模型（生产推荐）**

```dotenv
OPENAI_API_KEY=你的密钥
OPENAI_BASE_URL=https://你的兼容接口/v1
OPENAI_MODEL=你的模型名
GITHUB_TOKEN=你的GitHub令牌
MOCK_MODEL=false
```

**B. 仅联调界面（不产生真实回答）**

```dotenv
MOCK_MODEL=true
```

**C. 访客自带模型**：服务端不填 `OPENAI_API_KEY`。访客必须在页面里填写自己的地址和 Key，每次请求随请求体发送；检索 Agent 与最终回答都会使用访客配置，但片段预翻译固定走服务端 Key，没有 Key 时不会预热。这种模式完全依赖访客自己配置，不建议作为生产默认。

| 变量 | 必填 | 默认值 | 作用 |
| --- | --- | --- | --- |
| `OPENAI_API_KEY` | 视情况 | 空 | 服务端模型密钥；`MOCK_MODEL=true` 或访客自带配置时可不填 |
| `OPENAI_BASE_URL` | 否 | `https://api.openai.com/v1` | OpenAI 兼容接口地址 |
| `OPENAI_MODEL` | 否 | `gpt-4o-mini` | 默认模型名 |
| `GITHUB_TOKEN` | 强烈建议 | 空 | 只发给 `api.github.com`；全量同步 43 个仓库，未认证只有 60 次/小时，会被限流且可能不完整 |
| `MOCK_MODEL` | 否 | `false` | `true` 时不调用模型，返回内置示例 |
| `CHUNK_TRANSLATION` | 否 | 开启 | `false` 关闭中文片段预翻译与预热 |
| `TRANSLATION_PREWARM_LIMIT` | 否 | `50` | 每次预热最多新增译文片段数（1–500） |
| `QUERY_MODEL_TRANSLATION` | 否 | `false` | `true` 时用模型改写检索词，默认走本地映射 |
| `REFERENCE_SYNC_MAX_AGE_HOURS` | 否 | `24` | 已成功分片的复用有效期（小时） |

不打印密钥地确认变量已填：

```bash
node -e "for (const l of require('fs').readFileSync('.env.local','utf8').split('\n')) { const m=l.match(/^([A-Z0-9_]+)=(.*)$/); if(m) console.log(m[1]+'='+(m[2].trim()?'<已设置>':'<空>')); }"
```

预期：`OPENAI_API_KEY=<已设置>`、`GITHUB_TOKEN=<已设置>`、`MOCK_MODEL=false`。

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
✓ Generating static pages (4/4)

Route (app)
┌ ƒ /
├ ƒ /_not-found
├ ƒ /api/chat
└ ƒ /api/health
```

四个路由都是 `ƒ`（按请求渲染）是正确的，不要改成静态。构建失败时先读第一条 TypeScript 报错；构建阶段不访问模型，所以密钥错误不会在这里暴露。

## 4. 首轮资料同步（必须）

`content/references/generated/` 的 readme/docs/build/license/api/stack 分片不入库，新机器必须自己拉一次：

```bash
cd /home/lnb/SamuelPortal-Chat
set -a; . ./.env.local; set +a
npm run sync:references
```

预期日志：

```
[时间戳] reference sync start: 43 projects, topics=readme,docs,build,license,api,stack (authenticated)
[时间戳] translation queue: N pending -> content/references/generated/_translation-queue.md
[时间戳] reference sync done: N shards ok, N missing, N needs-translation, 0 failed, lastSuccessAt=..., lastFullSuccessAt=...
[时间戳] translation prewarm: started in background -> .cache/translation-prewarm.log
```

- 出现 `(authenticated)` 表示令牌已生效；出现 `WARN GitHub 未认证` 说明环境变量没加载或令牌为空，同步结果可能不完整。
- `missing` 是仓库本来没有该类文件，属正常；`failed` 才是失败，退出码为 1。
- 单个仓库调试：`node scripts/sync-references.mjs --only=Armorial-Core,Scribe`。
- 强制刷新：`REFERENCE_SYNC_FORCE=1 npm run sync:references`。

同步完成后，`/api/health` 的 `referenceSync.status` 应为 `ran`，`referenceCount` 会从约 25 升到约 88（6 份根目录正本 + 44 份生成分片 + 38 份 stack；检索侧最多加载 50 份非 stack 文档，所以不是分片总数）。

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

- 每次最多新增 50 条，反复执行直到 `translated=0` 即可补齐；缓存上限 2000 条，自动淘汰旧条目。
- `MOCK_MODEL=true`、`CHUNK_TRANSLATION=false` 或没有 Key 时脚本会打印 `skipped` 并正常退出。
- 这不是上线前置条件：没有预热时，首次中文提问先看英文原文，译文在后台生成，下一次请求命中缓存。

## 6. 启动服务

先手动跑一遍确认，再交给 PM2。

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

### 用 PM2 常驻

```bash
npm i -g pm2            # 已安装可跳过
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup             # 按输出提示执行那条 sudo 命令，配置开机自启
pm2 status
pm2 logs samuel-portal-chat
```

预期：`pm2 status` 中 `samuel-portal-chat` 为 `online`，`restart` 为 0，`memory` 稳定在 1G 以下（超过会自动重启）。

注意：

- PM2 只负责 `npm start`，**部署前必须先 `npm run build`**，否则启动报找不到生产构建。
- `ecosystem.config.cjs` 把 `cwd` 固定为仓库根目录，因为 `content/` 在运行时按 `process.cwd()` 读取；换目录部署必须保持同样结构。
- 进程只监听 `127.0.0.1:3001`，不要在公网直接暴露 3001。

## 7. 每日资料同步（可选）

```bash
sudo cp deploy/systemd/samuel-portal-reference-sync.* /etc/systemd/system/
# 若 Node 路径不是 /home/lnb/.nvm/versions/node/v24.18.0/bin/node，先改 ExecStart
sudo systemctl daemon-reload
sudo systemctl enable --now samuel-portal-reference-sync.timer
systemctl list-timers samuel-portal-reference-sync.timer
```

立刻跑一次验证，不用等到凌晨：

```bash
sudo systemctl start samuel-portal-reference-sync.service
journalctl -u samuel-portal-reference-sync.service -n 100
```

预期：日志结构与第 4 步一致；timer 显示下次执行时间（默认每天 04:17，带最多 15 分钟随机延迟）。

unit 已固定 `User=lnb`，必须与运行 PM2 的用户一致，否则生成物和 `.cache` 会变成 root 所有，应用写不进译文缓存。换机器时同时修改 `WorkingDirectory`、`ExecStart` 和 `User/Group`。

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
| 1 | 进程在线 | `pm2 status` | `samuel-portal-chat` 为 `online`，`restart` 为 0 |
| 2 | 健康接口 | `curl -sS -w '\n%{http_code}\n' http://127.0.0.1:3001/api/health` | HTTP 200，`"ok":true` |
| 3 | 模型模式 | 读第 2 步输出 | `modelMode` 为 `live`（或有意设置的 `mock`）；`modelTarget.model` 与 `OPENAI_MODEL` 一致；`modelTarget.baseUrlHost` 是预期域名；`apiKeyConfigured` 为 `true` |
| 4 | 语料数量 | 同上 | `referenceCount` 全量同步后约 88（≥80）；只有约 25 说明没跑同步 |
| 5 | 同步状态 | 同上 | `referenceSync.status` 为 `ran`，`lastSuccessAt` 非 null，`github.tokenConfigured` 为 `true`，`translationPending` 为 0 |
| 6 | 译文缓存 | 同上 | `translationCache.enabled` 为 `true`；预热跑过后 `translationCache.prewarm` 不为 null |
| 7 | 页面可访问 | `curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3001/` | 200 |
| 8 | 真实提问 | 见下方 curl | 200 + `text/event-stream`，有 `text-delta` 内容 |
| 9 | 反向代理 | `curl -sS -o /dev/null -w '%{http_code}\n' https://portal.example.com/api/health` | 200 |
| 10 | 日志干净 | `pm2 logs --nostream --lines 50` | 没有反复出现的 500 / `skillUnavailable` / `referencesUnavailable` |

第 2 步的响应结构（字段名以代码为准，值为示例）：

```json
{
  "ok": true,
  "referenceCount": 88,
  "modelMode": "live",
  "modelTarget": { "mode": "live", "model": "gpt-4o-mini", "baseUrlHost": "api.openai.com", "apiKeyConfigured": true },
  "remoteReferences": { "outcome": "never", "searches": 0, "githubTokenConfigured": true, "lastError": null },
  "referenceSync": {
    "status": "ran",
    "lastSuccessAt": "2026-11-30T11:30:50.885Z",
    "translationPending": 0,
    "github": { "tokenConfigured": true, "limitPerHour": 5000, "mayBeIncomplete": false }
  },
  "referenceLanguage": { "rootDocuments": 6, "englishRootDocuments": 6, "chineseFallbacks": [] },
  "translationCache": { "enabled": true, "hits": 0, "misses": 0, "failures": 0, "prewarm": null }
}
```

字段含义与排查方向：

- `remoteReferences.outcome`：`never` 表示还没触发过远程检索（正常）；另有 `ok` / `empty` / `filtered` / `exhausted` / `degraded` / `failed`，非 `ok` 时看 `lastError` 与 `consecutiveFailures`。
- `referenceSync.github.mayBeIncomplete`：`true` 说明本次同步没有令牌，语料可能不全。
- `referenceLanguage.chineseFallbacks`：非空表示有中文分片缺英文正本，会回落到中文，属内容维护问题，不影响运行。
- `contextBudget` / `queryRouting` / `referenceAgent`：运行期计量，刚启动全为 0 是正常的。

真实提问验证（SSE，最长约 120 秒）：

```bash
curl -N -sS http://127.0.0.1:3001/api/chat \
  -H 'Content-Type: application/json' \
  -d '{"messages":[{"id":"m1","role":"user","parts":[{"type":"text","text":"介绍一下你自己"}]}]}'
```

预期：先出现 `data: {"type":"start",...}`，随后是 `reasoning-delta` / `text-delta` 流。若立刻返回 `{"error":"..."}`，按错误码查下一节。

## 10. 常见失败与处理

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| `next start` 报找不到 `.next` / 生产构建 | 没执行 `npm run build`，或构建目录被清 | 重新 `npm run build` 后 `pm2 reload` |
| `npm ci` 报 `EBADENGINE` | Node < 20.9 | 升级 Node |
| 启动报 `EADDRINUSE` | 3001 被占用 | `ss -lntp \| grep 3001` 找到进程；确认没有重复的 PM2 实例 |
| 浏览器打不开公网域名，502 | 后端没起或代理端口不符 | `pm2 status`、`curl 127.0.0.1:3001/api/health` 对照 |
| 聊天返回 503 `modelUnconfigured` | 没有 `OPENAI_API_KEY` 且没开 `MOCK_MODEL` | 填 Key 或临时开 mock，重启进程 |
| 回答像模板 | `MOCK_MODEL=true`，或访客浏览器里存了错误的自定义配置 | 检查 `.env.local` 与页面模型设置 |
| 回答一次性刷出、不是逐字 | 代理开了缓冲 | Nginx `proxy_buffering off` |
| 429 `tooManyRequests` | 同一客户端 IP 每分钟超过 20 次；或代理没清洗 `X-Forwarded-For` | 等待 `Retry-After`；检查代理头 |
| 503 `busy` | 同时进行中的回答达到 5 个 | 稍后重试 |
| 500 `skillUnavailable` | `content/skills/portal-fixed/SKILL.md` frontmatter 不合法或文件过大 | 按 README 的 Skill 约束修正，不改代码 |
| 500 `referencesUnavailable` | 读 `content/references` 权限或路径错误 | 确认运行用户对仓库目录可读；目录不存在会被当作空语料 |
| 504 `timeout` | 单请求超过约 120 秒 | 检查模型接口与网络；远程抓取失败会拖慢 |
| `referenceCount` 只有约 25 | 没跑资料同步 | 按第 4 步执行，注意先 `source .env.local` |
| 同步日志出现 `WARN GitHub 未认证` | `GITHUB_TOKEN` 没进环境变量 | 手动运行时先 `set -a; . ./.env.local; set +a`；timer 检查 `EnvironmentFile` |
| 同步大量 `failed` / 401 / 403 | 令牌失效、私有仓无权限、网络不通 | 换令牌、确认仓库权限、核对出网 |
| `referenceSync.status` 一直 `not-run` | 从没成功写出分片 | 跑同步并查看 stderr 的 `FAIL` 行 |
| 中文问答没变快 | 预热未完成或 `.cache` 不可写 | 重复 `npm run prewarm:translations`；确认运行用户可写 `.cache/` |
| 远程资料一直为空 | 出网/DNS/令牌问题，或资料里的链接是相对路径 | 检查网络与白名单，必要时 `rm -rf .cache` 后 `pm2 reload` |
| 访客自定义模型地址被拒绝 | 非 `https`、内网/保留地址、带账号密码或 query | 这是 SSRF 防护，换公网 HTTPS 地址 |

## 11. 更新、回滚与日常运维

更新：

```bash
cd /home/lnb/SamuelPortal-Chat
git pull
npm ci
npm run build
pm2 reload samuel-portal-chat
curl -sS http://127.0.0.1:3001/api/health | head -c 200
```

回滚：检出上一个可用 commit，重复 `npm ci` → `npm run build` → `pm2 reload`。

日常：

```bash
pm2 logs samuel-portal-chat            # 应用日志
journalctl -u samuel-portal-reference-sync.service -n 100   # 同步日志
tail -n 50 .cache/translation-prewarm.log                   # 预热日志
rm -rf .cache && pm2 reload samuel-portal-chat              # 强制刷新远程资料与译文缓存
```

安全边界：

- `.env.local` 权限 `600`，绝不提交；`.gitignore` 已忽略。
- 只监听 `127.0.0.1`，公网入口只走反向代理。
- 限流是进程内 Map：重启清零、多实例不共享；代理头未清洗时可能被绕过。
- 访客自带模型配置只存在其浏览器 `localStorage`，服务端不持久化。
