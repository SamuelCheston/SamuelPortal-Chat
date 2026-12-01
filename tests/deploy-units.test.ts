import { access, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

const REPO_ROOT = process.cwd();
const UNIT_DIR = path.join(REPO_ROOT, "deploy", "systemd");
const DOC_PATH = path.join(REPO_ROOT, "docs", "deployment-acceptance.md");
const DOC_DIR_PATTERN = /文中命令默认部署在 `([^`]+)`/;

type UnitFile = { file: string; values: Map<string, string> };

function parseUnit(file: string, text: string): UnitFile {
  const values = new Map<string, string>();
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith("[")) continue;
    const separator = line.indexOf("=");
    if (separator === -1) continue;
    const key = line.slice(0, separator).trim();
    // systemd 允许同名键重复，后值覆盖先值
    values.set(key, line.slice(separator + 1).trim());
  }
  return { file, values };
}

async function loadUnits(): Promise<UnitFile[]> {
  const files = (await readdir(UNIT_DIR)).filter((file) => file.endsWith(".service")).sort();
  return Promise.all(
    files.map(async (file) => parseUnit(file, await readFile(path.join(UNIT_DIR, file), "utf8"))),
  );
}

async function documentedDeployDir(): Promise<string> {
  const doc = await readFile(DOC_PATH, "utf8");
  const match = doc.match(DOC_DIR_PATTERN);
  expect(match, "docs/deployment-acceptance.md 缺少“文中命令默认部署在 `<目录>`”这一句").not.toBeNull();
  const dir = match![1];
  expect(path.isAbsolute(dir), `文档里的部署目录必须是绝对路径，实际为 ${dir}`).toBe(true);
  return dir;
}

function insideOrEqual(target: string, dir: string): boolean {
  return target === dir || target.startsWith(`${dir}${path.sep}`);
}

describe("deploy/systemd units", () => {
  it("文档写明了线上部署目录", async () => {
    await documentedDeployDir();
  });

  it("每个 unit 的 WorkingDirectory/EnvironmentFile/ConditionPathExists/ExecStart 都落在文档的线上目录内", async () => {
    const deployDir = await documentedDeployDir();
    const units = await loadUnits();
    expect(units.length).toBeGreaterThan(0);

    const problems: string[] = [];
    for (const { file, values } of units) {
      const workingDir = values.get("WorkingDirectory");
      if (!workingDir) {
        problems.push(`${file}: 缺少 WorkingDirectory=`);
        continue;
      }
      if (workingDir !== deployDir) {
        problems.push(`${file}: WorkingDirectory=${workingDir}，与文档的线上目录 ${deployDir} 不一致`);
      }

      const environmentFile = values.get("EnvironmentFile");
      if (!environmentFile) {
        problems.push(`${file}: 缺少 EnvironmentFile=`);
      } else {
        const envPath = environmentFile.replace(/^-/, "");
        if (path.dirname(envPath) !== workingDir) {
          problems.push(`${file}: EnvironmentFile=${envPath} 不在自己的 WorkingDirectory ${workingDir} 下`);
        }
      }

      const condition = values.get("ConditionPathExists");
      if (condition && !insideOrEqual(condition, workingDir)) {
        problems.push(`${file}: ConditionPathExists=${condition} 不在自己的 WorkingDirectory ${workingDir} 下`);
      }

      const execStart = values.get("ExecStart");
      if (!execStart) {
        problems.push(`${file}: 缺少 ExecStart=`);
        continue;
      }
      const tokens = execStart.split(/\s+/).filter(Boolean);
      // 第一个 token 是可执行文件（如 node 的绝对路径），其余参数才应指向仓库
      const args = tokens.slice(1);
      const absoluteArgs = args.filter((arg) => arg.startsWith("/"));
      for (const arg of absoluteArgs) {
        if (!insideOrEqual(arg, workingDir)) {
          problems.push(`${file}: ExecStart 参数 ${arg} 不在自己的 WorkingDirectory ${workingDir} 下`);
        }
      }
      if (absoluteArgs.length === 0) {
        const relativeScript = args.find((arg) => !arg.startsWith("-") && arg.includes("/"));
        if (!relativeScript) {
          problems.push(`${file}: ExecStart 既没有指向 WorkingDirectory 的绝对路径，也没有相对脚本`);
        } else {
          try {
            await access(path.join(REPO_ROOT, relativeScript));
          } catch {
            problems.push(`${file}: ExecStart 的相对脚本 ${relativeScript} 在仓库里不存在`);
          }
        }
      }
    }

    expect(problems, problems.join("\n")).toEqual([]);
  });
});
