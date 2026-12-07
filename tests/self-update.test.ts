import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readlink, rename, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SCRIPT = path.join(process.cwd(), "scripts", "self-update.mjs");

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" }).trim();
}

async function writeExecutable(file: string, body: string): Promise<void> {
  await writeFile(file, body, { mode: 0o755 });
}

/**
 * 用假 release 走真实脚本：只替换 build/restart/health/sync 四条外部命令，
 * 目录、软链、git archive、flock、回滚逻辑都跑真代码。
 */
describe("self-update orchestrator (sandbox)", () => {
  it.skipIf(process.platform === "win32")("完成一次成功更新，并在注入失败时自动回滚", async () => {
    const sandbox = await mkdtemp(path.join(tmpdir(), "portal-self-update-"));
    const work = path.join(sandbox, "work");
    const source = path.join(sandbox, "source.git");
    const portalRoot = path.join(sandbox, "portal");
    const deployDir = path.join(sandbox, "deploy");
    const shared = path.join(portalRoot, "shared");
    const runningBuild = path.join(sandbox, "running-build-id");
    const syncLog = path.join(sandbox, "sync.log");

    await mkdir(work, { recursive: true });
    git(work, "init", "-q", "-b", "main");
    git(work, "config", "user.email", "test@example.com");
    git(work, "config", "user.name", "test");
    await mkdir(path.join(work, "content", "references", "generated"), { recursive: true });
    await writeFile(path.join(work, "content", "references", "generated", ".keep"), "");
    await writeFile(path.join(work, "release-build-id"), "good-1\n");
    git(work, "add", ".");
    git(work, "commit", "-q", "-m", "release 1");

    execFileSync("git", ["clone", "-q", "--bare", work, source], { stdio: "ignore" });

    await mkdir(shared, { recursive: true });
    await mkdir(path.join(shared, "cache"), { recursive: true });
    await mkdir(path.join(shared, "generated"), { recursive: true });
    await writeFile(path.join(shared, "env.local"), "OPENAI_API_KEY=test\n");

    const buildScript = path.join(sandbox, "build.sh");
    const restartScript = path.join(sandbox, "restart.sh");
    const healthScript = path.join(sandbox, "health.sh");
    const syncScript = path.join(sandbox, "sync.sh");

    await writeExecutable(
      buildScript,
      [
        "#!/bin/sh",
        "set -e",
        "mkdir -p .next",
        "cp release-build-id .next/BUILD_ID",
      ].join("\n"),
    );
    await writeExecutable(
      restartScript,
      [
        "#!/bin/sh",
        `cat "$PORTAL_DEPLOY_DIR/.next/BUILD_ID" > '${runningBuild}'`,
      ].join("\n"),
    );
    await writeExecutable(
      healthScript,
      [
        "#!/bin/sh",
        `build=$(cat '${runningBuild}' 2>/dev/null || echo none)`,
        `if [ "$build" = "bad" ]; then`,
        `  echo '{"ok":false,"buildId":"bad","referenceCount":90,"modelMode":"live"}'`,
        "else",
        `  printf '{"ok":true,"buildId":"%s","referenceCount":90,"modelMode":"live"}\\n' "$build"`,
        "fi",
      ].join("\n"),
    );
    await writeExecutable(syncScript, ["#!/bin/sh", `echo synced >> '${syncLog}'`].join("\n"));

    const baseEnv = {
      ...process.env,
      PORTAL_ROOT: portalRoot,
      PORTAL_DEPLOY_DIR: deployDir,
      PORTAL_SOURCE_REPO: source,
      PORTAL_SHARED_DIR: shared,
      PORTAL_LOCK_FILE: path.join(portalRoot, "update.lock"),
      PORTAL_HEALTH_TIMEOUT_MS: "1500",
      PORTAL_MIN_REFERENCE_COUNT: "80",
      PORTAL_KEEP_RELEASES: "2",
      PORTAL_BUILD_CMD: `sh '${buildScript}'`,
      PORTAL_RESTART_CMD: `sh '${restartScript}'`,
      PORTAL_HEALTH_CMD: `sh '${healthScript}'`,
      PORTAL_SYNC_CMD: `sh '${syncScript}'`,
      SANDBOX: sandbox,
    };

    const runUpdater = (mode: string) => {
      const result = spawnSync(process.execPath, [SCRIPT, mode], {
        cwd: process.cwd(),
        env: baseEnv,
        encoding: "utf8",
      });
      return { status: result.status, stdout: result.stdout, stderr: result.stderr };
    };

    // 1. 旧部署仍在真实目录中：首次构建不修改旧产物
    await mkdir(path.join(deployDir, ".next"), { recursive: true });
    await writeFile(path.join(deployDir, ".next", "BUILD_ID"), "legacy\n");
    const boot = runUpdater("--bootstrap");
    expect(boot.status, boot.stderr).toBe(0);
    const releaseDir = boot.stdout.match(/RELEASE_DIR=(.+)/)?.[1]?.trim();
    expect(releaseDir).toBeTruthy();
    expect(await readFile(path.join(releaseDir!, ".next", "BUILD_ID"), "utf8")).toBe("good-1\n");
    expect(await readFile(path.join(deployDir, ".next", "BUILD_ID"), "utf8")).toBe("legacy\n");

    // 模拟迁移完成：部署目录变成指向 release 的软链
    await rename(deployDir, path.join(sandbox, "legacy"));
    await symlink(path.relative(path.dirname(deployDir), releaseDir!), deployDir);
    expect(runUpdater("--bootstrap").status).toBe(60);

    // 2. 远端出现新提交，更新成功
    await writeFile(path.join(work, "release-build-id"), "good-2\n");
    git(work, "commit", "-q", "-am", "release 2");
    const success = runUpdater("--once");
    expect(success.status, success.stderr).toBe(0);
    const afterSuccess = path.resolve(path.dirname(deployDir), await readlink(deployDir));
    expect(afterSuccess).not.toBe(releaseDir);
    expect((await readFile(path.join(afterSuccess, ".next", "BUILD_ID"), "utf8")).trim()).toBe("good-2");
    expect((await readFile(runningBuild, "utf8")).trim()).toBe("good-2");
    expect(await readFile(syncLog, "utf8")).toContain("synced");
    const stateAfterSuccess = JSON.parse(await readFile(path.join(portalRoot, "state.json"), "utf8"));
    expect(stateAfterSuccess.current).toBe(afterSuccess);

    // 3. 新版本健康检查失败，自动回滚
    await writeFile(path.join(work, "release-build-id"), "bad\n");
    git(work, "commit", "-q", "-am", "release 3 (bad)");
    const failure = runUpdater("--once");
    expect(failure.status, failure.stderr).toBe(30);
    expect(failure.stdout).toContain("回滚成功");
    const afterRollback = path.resolve(path.dirname(deployDir), await readlink(deployDir));
    expect(afterRollback).toBe(afterSuccess);
    expect((await readFile(runningBuild, "utf8")).trim()).toBe("good-2");
    const stateAfterRollback = JSON.parse(await readFile(path.join(portalRoot, "state.json"), "utf8"));
    expect(stateAfterRollback.sha).toBe(stateAfterSuccess.sha);
  }, 60_000);
});
