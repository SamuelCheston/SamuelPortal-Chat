# 自更新（release 目录 + 跟随 main）

本文是 Portal 自更新的操作手册。目标：机器自己发现 `origin/main` 有新提交，在独立 release 目录里安装依赖并构建，原子切换 `current` 软链，重启服务，做健康检查；失败自动切回上一版。更新完成后顺带跑一次资料同步。

## 0. 边界与前提

- **只在 new release 里构建**：构建失败、依赖安装失败都不碰正在运行的那一版。
- **运行态数据外置**：`.env.local`、`.cache/`、`content/references/generated/` 放在 `/home/lnb/portal/shared/`，每个 release 用软链引用；release 删除不会丢数据。
- **更新进程不跑在应用 cgroup 里**：应用 unit 是默认的 `KillMode=control-group`，在应用内部重启会把自己一起杀掉。更新由独立 oneshot unit 触发，单实例互斥由脚本内部的 `flock` 保证。
- **停机约 1 秒**：本机没有反向代理，只有 `127.0.0.1:3001`，因此是「切软链 → 重启 → 健康检查」的单实例切换，不做蓝绿双实例。
- **健康检查自证版本**：`/api/health` 已增加 `buildId` 字段（读 `current/.next/BUILD_ID`）。更新后要求它等于新 release 的 BUILD_ID；回滚到旧版本时，旧代码如果还没有该字段，只记录 WARN，不当作回滚失败。

## 1. 目录布局

```
/home/lnb/portal/
├── source.git/                 # 只读 mirror，更新源
├── releases/
│   ├── <sha8>-<时间戳>/        # 每个版本一份完整检出 + node_modules + .next
│   └── ...
├── shared/
│   ├── env.local               # 生产 .env.local（权限 600）
│   ├── cache/                  # 原 .cache
│   └── generated/              # 原 content/references/generated
├── state.json                  # 当前/上一版、sha、buildId，回滚依据
└── update.lock                 # flock 锁文件

/home/lnb/SamuelPortal-Chat-answer -> /home/lnb/portal/releases/<sha8>-<时间戳>
```

部署目录仍然是 `/home/lnb/SamuelPortal-Chat-answer`，只是从真实目录变成软链。应用 unit 不需要改路径，`WorkingDirectory`、`ConditionPathExists`、`EnvironmentFile` 都会跟随软链解析。

## 2. 组件

| 文件 | 作用 |
| --- | --- |
| `scripts/self-update.mjs` | 更新/检查/首次构建/回滚，内部 `flock` 单实例 |
| `deploy/systemd/samuel-portal-update.service` | oneshot，独立 cgroup；`TimeoutStartSec=0`，构建与同步可以跑很久 |
| `deploy/systemd/samuel-portal-update.timer` | 开机 5 分钟后首次检查，之后每 15 分钟检查 `origin/main` |
| `app/api/health/route.ts` | 新增 `buildId` 字段 |

退出码：

| 退出码 | 含义 |
| --- | --- |
| 0 | 成功，或 `--check` 确认已是最新 |
| 10 | `--check` 发现远端有新提交 |
| 20 | 另一个更新进程持有锁 |
| 30 | 更新失败，已自动回滚（构建失败时则是线上未改动） |
| 40 | 更新失败且回滚失败，**必须人工介入** |
| 50 | 应用已更新，但资料同步失败；不回滚，下一轮定时器会重试 |
| 60 | 前置条件不满足（缺 source.git、shared/env.local、部署目录不是软链等） |

## 3. 一次性安装（在旧目录还是真实目录时做）

### 3.1 建 mirror 与目录

```bash
mkdir -p /home/lnb/portal/{releases,shared/cache,shared/generated}
git clone --mirror https://github.com/SamuelCheston/SamuelPortal-Chat.git /home/lnb/portal/source.git
```

### 3.2 把运行态数据搬到 shared

先不要停服务，只复制：

```bash
cp -L /home/lnb/SamuelPortal-Chat-answer/.env.local /home/lnb/portal/shared/env.local
chmod 600 /home/lnb/portal/shared/env.local
cp -a /home/lnb/SamuelPortal-Chat-answer/.cache/. /home/lnb/portal/shared/cache/
cp -a /home/lnb/SamuelPortal-Chat-answer/content/references/generated/. /home/lnb/portal/shared/generated/
```

说明：

- `.env.local` 目前是指向开发仓库的软链，复制后用真实文件，生产不再依赖 `/home/lnb/SamuelPortal-Chat`。
- `generated` 里有 6 份根目录正本之外的同步分片（188 个文件），必须一起搬，否则新版本 `referenceCount` 会掉到 20 多。

### 3.3 构建第一个 release（不切换）

```bash
cd /home/lnb/SamuelPortal-Chat-answer
node scripts/self-update.mjs --bootstrap
```

输出：

```
RELEASE_DIR=/home/lnb/portal/releases/<sha8>-<时间戳>
BUILD_ID=...
SHA=...
```

`--bootstrap` 只构建，不切软链、不重启、不跑同步。构建完成后先做彩排（可选但推荐，见 4.2）。

## 4. 首次上线（大跨度变更，需要人工确认）

线上此前落后 `origin/main` 16 个提交，这次切换是跨度最大的一次，必须由人确认以下三步再继续。

### 4.1 记录现场

```bash
cat /home/lnb/SamuelPortal-Chat-answer/.next/BUILD_ID
systemctl --user status samuel-portal-chat.service --no-pager | head -5
curl -sS http://127.0.0.1:3001/api/health | head -c 200
```

### 4.2 彩排新版本（强烈建议）

用另一个 unit 名和端口把 bootstrap 出来的 release 跑起来，确认页面和真实提问正常，再停掉：

```bash
DIR=$(ls -dt /home/lnb/portal/releases/* | head -1)
PORT=3101
sed -e "s|/home/lnb/SamuelPortal-Chat-answer|$DIR|g" \
    -e "s|--port 3001|--port $PORT|g" \
    /home/lnb/SamuelPortal-Chat-answer/deploy/systemd/samuel-portal-chat.service \
  > ~/.config/systemd/user/portal-rehearsal.service
systemctl --user daemon-reload
systemctl --user start portal-rehearsal.service
curl -sS http://127.0.0.1:$PORT/api/health | head -c 300
# 浏览器打开 http://127.0.0.1:3101 走一遍真实提问
systemctl --user stop portal-rehearsal.service
```

确认点：`/api/health` 的 `buildId` 与 `$DIR/.next/BUILD_ID` 一致，`referenceCount` ≥ 80，真实提问能出流。

> 彩排实例与线上共用 `shared/generated` 和 `shared/cache`；彩排期间不要同时跑资料同步。

### 4.3 停机、替换目录、切软链

```bash
systemctl --user stop samuel-portal-chat.service
cd /home/lnb/SamuelPortal-Chat
git worktree move /home/lnb/SamuelPortal-Chat-answer /home/lnb/portal/legacy-answer
DIR=$(ls -dt /home/lnb/portal/releases/* | head -1)
ln -s "$DIR" /home/lnb/SamuelPortal-Chat-answer
ls -l /home/lnb/SamuelPortal-Chat-answer
```

`git worktree move` 而不是 `mv`，是为了让主仓的 worktree 记录一起更新；`legacy-answer` 先留着，确认没问题后再删。

### 4.4 安装更新 unit 与定时器

```bash
cd /home/lnb/SamuelPortal-Chat-answer
mkdir -p ~/.config/systemd/user
cp deploy/systemd/samuel-portal-update.service deploy/systemd/samuel-portal-update.timer ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now samuel-portal-update.timer
systemctl --user list-timers samuel-portal-update.timer
```

### 4.5 启动并确认

```bash
systemctl --user start samuel-portal-chat.service
for i in $(seq 1 30); do curl -sS -o /dev/null http://127.0.0.1:3001/api/health 2>/dev/null && break; sleep 1; done
curl -sS http://127.0.0.1:3001/api/health | head -c 400
cat /home/lnb/SamuelPortal-Chat-answer/.next/BUILD_ID
```

通过标准：

- `/api/health` 返回 200，`"ok":true`，`buildId` 与 `current/.next/BUILD_ID` 相同；
- `referenceCount` ≥ 80，`modelMode` 与 `.env.local` 一致；
- `journalctl --user -u samuel-portal-chat.service -n 30 --no-pager` 里有 `starting BUILD_ID=` 且一致。

### 4.6 确认定时器不会立刻再更新

bootstrap 已经构建了最新 main，所以第一次 timer 触发时脚本会判定「已是最新」并退出 0。手动跑一次确认：

```bash
systemctl --user start samuel-portal-update.service
journalctl --user -u samuel-portal-update.service -n 50 --no-pager
```

看到 `已是最新（<sha>）` 即可。

### 4.7 清理旧目录（确认稳定后）

```bash
cd /home/lnb/SamuelPortal-Chat
git worktree remove --force /home/lnb/portal/legacy-answer
```

## 5. 日常操作

```bash
# 只看远端有没有新提交
cd /home/lnb/SamuelPortal-Chat-answer && node scripts/self-update.mjs --check

# 立刻手动更一次（定时器每 15 分钟也会做同样的事）
node scripts/self-update.mjs --once

# 回滚到上一版并重启
node scripts/self-update.mjs --rollback

# 更新日志
journalctl --user -u samuel-portal-update.service -n 100 --no-pager
```

手动跑 `--once` 时如果还要跑资料同步，先把密钥加载进当前 shell（systemd 触发时由 unit 的 `EnvironmentFile` 注入，不需要这一步）：

```bash
set -a; . /home/lnb/portal/shared/env.local; set +a
node scripts/self-update.mjs --once
```

## 6. 回滚

自动回滚：新版本重启后健康检查失败（`ok`、`referenceCount`、`modelMode`、`buildId` 任一不符），脚本会切回 `state.json` 里记录的上一版、重启并做一次宽松健康检查，退出码 30。

人工回滚：

```bash
cd /home/lnb/SamuelPortal-Chat-answer
node scripts/self-update.mjs --rollback
```

回滚后确认：

```bash
curl -sS http://127.0.0.1:3001/api/health | head -c 300
cat /home/lnb/SamuelPortal-Chat-answer/.next/BUILD_ID
readlink -f /home/lnb/SamuelPortal-Chat-answer
```

旧 release 目录不会被立即删除；`state.json` 只保留 current/previous 两个指针，清理按磁盘水位执行。

## 7. 清理策略

- 至少保留 2 个 release（当前版 + 上一版）；`PORTAL_KEEP_RELEASES` 可调大。
- 清理前检查 `df`，可用空间低于 `PORTAL_MIN_FREE_GB`（默认 5G）时跳过清理并打 WARN。
- 只删 `releases/` 下的目录，且永远跳过 current 和 previous；`shared/`、`source.git/`、锁文件不在清理范围。

单个 release 约 1GB（`node_modules` 0.87G + `.next` 0.13G），按当前 41G 可用空间保留 2–3 份没有问题。

## 8. 排查

| 现象 | 处理 |
| --- | --- |
| 退出码 20 | 另一个更新进程持锁。看 `systemctl --user status samuel-portal-update.service`，等它跑完，不要手动删锁或杀构建 |
| 退出码 30 | 新版本失败已回滚。看 `journalctl --user -u samuel-portal-update.service` 里的 `ERROR`，失败 release 会保留在 `releases/` 里供复查 |
| 退出码 40 | 回滚也失败。按顺序人工处理：`readlink -f /home/lnb/SamuelPortal-Chat-answer` 确认当前指向 → `systemctl --user status samuel-portal-chat.service` → 手工切回上一版软链并 `systemctl --user restart` |
| 退出码 50 | 应用已更新，资料同步失败。确认 `.cache`/`generated` 可写、`GITHUB_TOKEN` 有效，再手动跑一次 `npm run sync:references` |
| `buildId` 为 null | 旧版本没有这个字段，或没在 `.next` 存在的情况下启动。部署新版后应出现 |
| 回滚时 WARN 缺少 buildId | 上一版是旧代码，没有字段；其余检查通过即算回滚成功 |
| `ConditionPathExists` 不满足 | `current` 软链指向的 release 没有 `.next/BUILD_ID`。不要手工建空文件，重新 `--bootstrap` 或切回上一版 |
| 构建很慢或把机器打满 | 构建在 release 目录内串行执行，更新 unit 已设 `Nice=10`；不要在同一个窗口再手动跑 build |

## 9. 仍然由人做的事

- 第一次上线（第 4 节）：停机、移动旧目录、切软链、启动，需要人工执行并确认彩排结果。
- 退出码 40 的人工恢复。
- 修改 `.env.local`、mirror 地址、健康阈值等配置后，重启 `samuel-portal-update.timer` 或手动跑一次。
- 删除 `legacy-answer` 前的最终确认。
