#!/usr/bin/env node
/**
 * Portal 自更新：跟随 main，按 release 目录构建、原子切换软链、重启并做健康检查。
 *
 * 设计约束（不要让脚本越过）：
 * - 只在新的 release 目录里安装依赖与构建，构建失败不碰线上；
 * - 切软链是原子的（临时软链 + rename），切换前必须有 .next/BUILD_ID；
 * - 重启由独立 transient unit / 独立 oneshot 触发，本脚本绝不跑在 app 的 cgroup 里；
 * - 切换后健康检查失败要自动切回上一版并重启；
 * - 运行态数据（.env.local、.cache、content/references/generated）在 shared 里共享，
 *   不随 release 复制或删除。
 *
 * 用法：
 *   node scripts/self-update.mjs --check      # 只检查远端是否有新提交
 *   node scripts/self-update.mjs --bootstrap  # 只构建第一个 release，不切换、不重启（首次上线用）
 *   node scripts/self-update.mjs --once       # 有新提交就更一次（定时器用）
 *   node scripts/self-update.mjs --rollback   # 切回上一版并重启
 *
 * 退出码：
 *   0  成功（或 --check 发现已是最新）
 *   10 --check 发现远端有新提交
 *   20 另一个更新进程持锁
 *   30 更新失败，已自动回滚
 *   40 更新失败且回滚失败（需要人工介入）
 *   50 应用已更新成功，但资料同步失败（不回滚，下一轮定时器会重试）
 *   60 配置/目录前置条件不满足
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import {
  access,
  lstat,
  mkdir,
  readdir,
  readFile,
  readlink,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_PATH = fileURLToPath(import.meta.url);

const EXIT = {
  ok: 0,
  updateAvailable: 10,
  locked: 20,
  rolledBack: 30,
  rollbackFailed: 40,
  syncFailed: 50,
  precondition: 60,
};

const cfg = {
  root: path.resolve(process.env.PORTAL_ROOT || "/home/lnb/portal"),
  deployDir: path.resolve(process.env.PORTAL_DEPLOY_DIR || "/home/lnb/SamuelPortal-Chat-answer"),
  sourceRepo: path.resolve(process.env.PORTAL_SOURCE_REPO || "/home/lnb/portal/source.git"),
  branch: process.env.PORTAL_BRANCH || "main",
  service: process.env.PORTAL_SERVICE || "samuel-portal-chat.service",
  healthUrl: process.env.PORTAL_HEALTH_URL || "http://127.0.0.1:3001/api/health",
  minReferenceCount: Number(process.env.PORTAL_MIN_REFERENCE_COUNT || 80),
  expectedModelMode: (process.env.PORTAL_EXPECTED_MODEL_MODE || "").trim(),
  keepReleases: Math.max(2, Number(process.env.PORTAL_KEEP_RELEASES || 2)),
  minFreeGb: Number(process.env.PORTAL_MIN_FREE_GB || 5),
  healthTimeoutMs: Number(process.env.PORTAL_HEALTH_TIMEOUT_MS || 60_000),
  syncEnabled: process.env.PORTAL_SYNC !== "0",
  syncCmd: process.env.PORTAL_SYNC_CMD || "node scripts/sync-references.mjs",
  // 以下三个命令留给沙箱验证替换，生产环境保持默认值。
  buildCmd: process.env.PORTAL_BUILD_CMD || "npm ci --include=dev --no-audit --no-fund && npm run build",
  restartCmd: process.env.PORTAL_RESTART_CMD || `systemctl --user restart ${process.env.PORTAL_SERVICE || "samuel-portal-chat.service"}`,
  healthCmd: process.env.PORTAL_HEALTH_CMD || "",
  lockFile: path.resolve(process.env.PORTAL_LOCK_FILE || path.join(process.env.PORTAL_ROOT || "/home/lnb/portal", "update.lock")),
  sharedDir: path.resolve(process.env.PORTAL_SHARED_DIR || path.join(process.env.PORTAL_ROOT || "/home/lnb/portal", "shared")),
};

const releasesDir = path.join(cfg.root, "releases");
const statePath = path.join(cfg.root, "state.json");

function log(message) {
  console.log(`[self-update ${new Date().toISOString()}] ${message}`);
}

function fail(message) {
  console.error(`[self-update ${new Date().toISOString()}] ERROR ${message}`);
}

function run(command, { cwd, env, capture = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn("/bin/sh", ["-c", command], {
      cwd,
      env: { ...process.env, ...env },
      stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
    });
    let stdout = "";
    let stderr = "";
    if (capture) {
      child.stdout.on("data", (chunk) => (stdout += chunk));
      child.stderr.on("data", (chunk) => (stderr += chunk));
    }
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) return resolve({ stdout, stderr });
      reject(new Error(`命令退出码 ${code}：${command}${stderr ? `\n${stderr.trim()}` : ""}`));
    });
  });
}

async function exists(target) {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}

/** 用 flock 保证同一时间只有一个更新进程；-E 75 把“锁被占用”和子进程失败区分开。 */
function reexecUnderFlock(argv) {
  if (process.env.PORTAL_UPDATE_LOCKED === "1") return;
  mkdirSync(cfg.root, { recursive: true });
  const result = spawnSync(
    "flock",
    ["-n", "-E", "75", cfg.lockFile, process.execPath, SCRIPT_PATH, ...argv],
    { stdio: "inherit", env: { ...process.env, PORTAL_UPDATE_LOCKED: "1" } },
  );
  if (result.error) {
    fail(`无法启动 flock：${result.error.message}`);
    process.exit(EXIT.precondition);
  }
  if (result.status === 75) {
    fail(`另一个更新进程持有 ${cfg.lockFile}，本次跳过`);
    process.exit(EXIT.locked);
  }
  process.exit(result.status ?? EXIT.precondition);
}

async function readBuildId(dir) {
  try {
    const value = (await readFile(path.join(dir, ".next", "BUILD_ID"), "utf8")).trim();
    return value || null;
  } catch {
    return null;
  }
}

async function readJson(file) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return null;
  }
}

async function writeJsonAtomic(file, value) {
  const tmp = `${file}.tmp`;
  await writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`);
  await rename(tmp, file);
}

async function prepareRoot() {
  for (const dir of [cfg.root, releasesDir, cfg.sharedDir, path.join(cfg.sharedDir, "cache"), path.join(cfg.sharedDir, "generated")]) {
    await mkdir(dir, { recursive: true });
  }
  const envFile = path.join(cfg.sharedDir, "env.local");
  if (!(await exists(envFile))) {
    throw new Error(`缺少 ${envFile}；首次上线前先把 .env.local 放到 shared 目录，见 docs/self-update.md`);
  }
  if (!(await exists(cfg.sourceRepo))) {
    throw new Error(`缺少更新源仓库 ${cfg.sourceRepo}；先按 docs/self-update.md 建 mirror clone`);
  }
}

async function fetchTarget() {
  await run(`git -C '${cfg.sourceRepo}' fetch --prune origin '${cfg.branch}'`);
  const { stdout } = await run(`git -C '${cfg.sourceRepo}' rev-parse FETCH_HEAD`, { capture: true });
  const sha = stdout.trim();
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`无法解析 ${cfg.branch} 的提交：${sha}`);
  return sha;
}

async function currentRelease() {
  try {
    const target = await readlink(cfg.deployDir);
    return path.resolve(path.dirname(cfg.deployDir), target);
  } catch {
    return null;
  }
}

async function assertDeployLink() {
  if (!(await exists(cfg.deployDir))) {
    throw new Error(`${cfg.deployDir} 不存在；首次上线先执行 --bootstrap 并按 docs/self-update.md 迁移`);
  }
  const current = await currentRelease();
  if (!current) {
    throw new Error(`${cfg.deployDir} 是真实目录或普通文件，不是软链；先按迁移步骤把它换成指向 releases 的软链`);
  }
  return current;
}

async function createRelease(sha) {
  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
  const releaseDir = path.join(releasesDir, `${sha.slice(0, 8)}-${stamp}`);
  await mkdir(releaseDir, { recursive: true });
  log(`解包 ${sha} 到 ${releaseDir}`);
  await run(
    `git -C '${cfg.sourceRepo}' archive --format=tar '${sha}' | tar -x -C '${releaseDir}'`,
  );
  await writeFile(path.join(releaseDir, ".release-sha"), `${sha}\n`);

  // 运行态数据全部外置：env、缓存、同步生成物都不进 release。
  const links = [
    [path.join(cfg.sharedDir, "env.local"), path.join(releaseDir, ".env.local")],
    [path.join(cfg.sharedDir, "cache"), path.join(releaseDir, ".cache")],
    [path.join(cfg.sharedDir, "generated"), path.join(releaseDir, "content", "references", "generated")],
  ];
  for (const [source, target] of links) {
    await rm(target, { recursive: true, force: true });
    await symlink(source, target);
  }
  return releaseDir;
}

async function buildRelease(releaseDir, releaseId) {
  log(`安装依赖并构建：${releaseDir}`);
  await run(cfg.buildCmd, { cwd: releaseDir, env: { PORTAL_RELEASE_ID: releaseId } });
  const buildId = await readBuildId(releaseDir);
  if (!buildId) {
    throw new Error(`构建完成但 ${releaseDir}/.next/BUILD_ID 不存在或为空；不切换软链`);
  }
  log(`构建产物就绪：BUILD_ID=${buildId}`);
  return buildId;
}

async function switchTo(releaseDir) {
  const tmp = path.join(cfg.root, `.current-${process.pid}.tmp`);
  await rm(tmp, { force: true });
  const relative = path.relative(path.dirname(cfg.deployDir), releaseDir);
  await symlink(relative, tmp);
  await rename(tmp, cfg.deployDir);
  log(`已切换 ${cfg.deployDir} -> ${relative}`);
}

async function restartService() {
  log(`重启服务：${cfg.restartCmd}`);
  await run(cfg.restartCmd, { cwd: cfg.deployDir });
}

async function fetchHealth() {
  if (cfg.healthCmd) {
    const { stdout } = await run(cfg.healthCmd, { cwd: cfg.deployDir, capture: true });
    return JSON.parse(stdout);
  }
  const response = await fetch(cfg.healthUrl, {
    signal: AbortSignal.timeout(5_000),
    headers: { "Cache-Control": "no-store" },
  });
  if (!response.ok) throw new Error(`健康接口返回 HTTP ${response.status}`);
  return response.json();
}

/**
 * strictBuildId=true 用于更新后的新版本（新代码一定带 buildId）；
 * 回滚到旧版本时旧代码可能没有该字段，这时只告警，不当作回滚失败。
 */
async function waitForHealthy(expectedBuildId, { strictBuildId } = { strictBuildId: true }) {
  const deadline = Date.now() + cfg.healthTimeoutMs;
  let lastError = "";
  while (Date.now() < deadline) {
    try {
      const health = await fetchHealth();
      if (health.ok !== true) throw new Error(`health.ok=${health.ok}`);
      if (Number(health.referenceCount) < cfg.minReferenceCount) {
        throw new Error(`referenceCount=${health.referenceCount} < ${cfg.minReferenceCount}`);
      }
      if (cfg.expectedModelMode && health.modelMode !== cfg.expectedModelMode) {
        throw new Error(`modelMode=${health.modelMode}，期望 ${cfg.expectedModelMode}`);
      }
      if (expectedBuildId) {
        if (!health.buildId) {
          if (strictBuildId) throw new Error("health 缺少 buildId，无法确认版本");
          log(`WARN 旧版本健康接口没有 buildId，无法自证版本（期望 ${expectedBuildId}）；其余检查通过`);
        } else if (health.buildId !== expectedBuildId) {
          throw new Error(`health.buildId=${health.buildId}，期望 ${expectedBuildId}`);
        }
      }
      log(`健康检查通过：buildId=${health.buildId ?? "n/a"} referenceCount=${health.referenceCount} modelMode=${health.modelMode}`);
      return health;
    } catch (error) {
      lastError = error.message;
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
  }
  throw new Error(`健康检查超时：${lastError}`);
}

async function runSync() {
  if (!cfg.syncEnabled) {
    log("PORTAL_SYNC=0，跳过资料同步");
    return;
  }
  log("资料同步开始");
  await run(cfg.syncCmd, { cwd: cfg.deployDir });
  log("资料同步完成");
}

async function cleanupReleases({ current, previous }) {
  const df = spawnSync("df", ["-Pk", cfg.root], { encoding: "utf8" });
  if (df.status === 0) {
    const line = df.stdout.trim().split("\n").at(-1) || "";
    const freeKb = Number(line.split(/\s+/)[3]);
    if (Number.isFinite(freeKb) && freeKb / 1024 / 1024 < cfg.minFreeGb) {
      log(`WARN 可用空间 ${(freeKb / 1024 / 1024).toFixed(1)}G 低于 ${cfg.minFreeGb}G，跳过旧 release 清理`);
      return;
    }
  }
  const entries = await readdir(releasesDir, { withFileTypes: true });
  const keep = new Set([current, previous].filter(Boolean).map((item) => path.resolve(item)));
  const releases = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const full = path.join(releasesDir, entry.name);
    releases.push({ full, mtime: (await stat(full)).mtimeMs });
  }
  releases.sort((a, b) => b.mtime - a.mtime);
  const survivors = new Set();
  for (const release of releases) {
    const isProtected = keep.has(release.full);
    if (isProtected || survivors.size < cfg.keepReleases) {
      survivors.add(release.full);
      continue;
    }
    log(`清理旧 release：${release.full}`);
    await rm(release.full, { recursive: true, force: true });
  }
}

async function doCheck() {
  const sha = await fetchTarget();
  const current = await currentRelease();
  const state = await readJson(statePath);
  const currentSha = state?.sha || (current ? (await readFile(path.join(current, ".release-sha"), "utf8").catch(() => "")).trim() : "");
  log(`远端 ${cfg.branch}=${sha}；当前=${currentSha || "无"}`);
  if (!current || currentSha !== sha) {
    log("发现新提交");
    return EXIT.updateAvailable;
  }
  log("已是最新");
  return EXIT.ok;
}

async function doBootstrap() {
  const deployEntry = await lstat(cfg.deployDir).catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (deployEntry && !deployEntry.isDirectory()) {
    throw new Error(`${cfg.deployDir} 已存在且不是真实目录。已迁移到 release 软链的实例请用 --once`);
  }
  const sha = await fetchTarget();
  const releaseDir = await createRelease(sha);
  const buildId = await buildRelease(releaseDir, path.basename(releaseDir));
  log("bootstrap 构建完成，未切换、未重启。");
  console.log(`RELEASE_DIR=${releaseDir}`);
  console.log(`BUILD_ID=${buildId}`);
  console.log(`SHA=${sha}`);
  return EXIT.ok;
}

async function doUpdate() {
  const sha = await fetchTarget();
  const current = await assertDeployLink();
  const state = await readJson(statePath);
  const currentSha = state?.sha || (await readFile(path.join(current, ".release-sha"), "utf8").catch(() => "")).trim();
  if (currentSha === sha) {
    if (cfg.syncEnabled && state?.syncOk === false) {
      log(`已是最新（${sha}），但上次资料同步失败，重试同步`);
      try {
        await runSync();
      } catch (error) {
        fail(`资料同步仍失败：${error.message}`);
        return EXIT.syncFailed;
      }
      await writeJsonAtomic(statePath, { ...state, syncOk: true, syncedAt: new Date().toISOString() });
      return EXIT.ok;
    }
    log(`已是最新（${sha}）`);
    return EXIT.ok;
  }

  log(`更新 ${currentSha || "未知"} -> ${sha}`);
  const releaseDir = await createRelease(sha);
  let buildId;
  try {
    buildId = await buildRelease(releaseDir, path.basename(releaseDir));
  } catch (error) {
    fail(`构建失败，线上未改动：${error.message}`);
    return EXIT.rolledBack;
  }

  await switchTo(releaseDir);
  try {
    await restartService();
    await waitForHealthy(buildId, { strictBuildId: true });
  } catch (error) {
    fail(`新版本启动或健康检查失败：${error.message}`);
    log(`回滚到 ${current}`);
    await switchTo(current);
    try {
      await restartService();
      const previousBuildId = await readBuildId(current);
      await waitForHealthy(previousBuildId, { strictBuildId: false });
      log("回滚成功");
      return EXIT.rolledBack;
    } catch (rollbackError) {
      fail(`回滚失败：${rollbackError.message}`);
      return EXIT.rollbackFailed;
    }
  }

  await writeJsonAtomic(statePath, {
    sha,
    buildId,
    current: releaseDir,
    previous: current,
    syncOk: !cfg.syncEnabled,
    updatedAt: new Date().toISOString(),
  });

  try {
    await runSync();
  } catch (error) {
    fail(`应用已更新到 ${sha}，但资料同步失败：${error.message}`);
    await cleanupReleases({ current: releaseDir, previous: current });
    return EXIT.syncFailed;
  }
  await writeJsonAtomic(statePath, {
    sha,
    buildId,
    current: releaseDir,
    previous: current,
    syncOk: true,
    updatedAt: new Date().toISOString(),
  });

  await cleanupReleases({ current: releaseDir, previous: current });
  log(`更新完成：${sha}`);
  return EXIT.ok;
}

async function doRollback() {
  const state = await readJson(statePath);
  const current = await assertDeployLink();
  const previous = state?.previous ? path.resolve(state.previous) : null;
  if (!current || !previous || !(await exists(previous))) {
    throw new Error("没有可回滚的上一版（state.json 缺少 previous，或目录已不存在）");
  }
  if (!(await readBuildId(previous))) {
    throw new Error(`上一版 ${previous} 缺少 .next/BUILD_ID，拒绝切换`);
  }
  log(`回滚 ${current} -> ${previous}`);
  await switchTo(previous);
  await restartService();
  try {
    await waitForHealthy(await readBuildId(previous), { strictBuildId: false });
  } catch (error) {
    fail(`回滚后健康检查失败：${error.message}`);
    return EXIT.rollbackFailed;
  }
  await writeJsonAtomic(statePath, {
    ...state,
    current: previous,
    previous: current,
    updatedAt: new Date().toISOString(),
  });
  log("回滚完成");
  return EXIT.ok;
}

async function main() {
  const mode = process.argv.includes("--bootstrap")
    ? "bootstrap"
    : process.argv.includes("--rollback")
      ? "rollback"
      : process.argv.includes("--check")
        ? "check"
        : "once";

  const forwarded = process.argv.slice(2);
  reexecUnderFlock(forwarded);

  if (mode === "check") {
    await mkdir(cfg.root, { recursive: true });
    if (!(await exists(cfg.sourceRepo))) {
      throw new Error(`缺少更新源仓库 ${cfg.sourceRepo}；先按 docs/self-update.md 建 mirror clone`);
    }
    return doCheck();
  }

  await prepareRoot();
  if (mode === "bootstrap") return doBootstrap();
  if (mode === "rollback") return doRollback();
  return doUpdate();
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    fail(error.message);
    process.exit(error.message.startsWith("另一个更新进程") ? EXIT.locked : EXIT.precondition);
  });
