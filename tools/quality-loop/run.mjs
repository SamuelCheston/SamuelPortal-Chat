import path from "node:path";
import { writeFile } from "node:fs/promises";
import { buildRound } from "./build.mjs";

// Rebuilds the 26 evaluation requests through the production retrieval chain.
// It does not answer or score them; use gate.mjs for an automated end-to-end
// run, or the isolated sub-session protocol in README.md.
//
// Usage: node tools/quality-loop/run.mjs <round> [on|off]

const root = process.cwd();
const round = process.argv[2] || "0";
const remoteMode = process.argv[3] || "on"; // on | off
const outDir = path.join(root, ".quality-loop", `round-${round}`);
const docsDir = path.join(root, "docs", "research", "2026-11-30-answer-quality-loop");

const { results: clean, systemTokens, corpusSize } = await buildRound({ root, remoteMode, outDir });

const table = [
  `# 第 ${round} 轮请求重建摘要`,
  "",
  `- 生成时间：${new Date().toISOString()}`,
  `- 远端：${remoteMode === "on" ? "开启（GitHub 抓取 + 确定性选段；未调用研究 Agent 模型）" : "关闭"}`,
  "- 作答协议：每题一个独立子会话（禁止一个会话批量作答多题，避免证据串题）。",  `- 语料块：${corpusSize}；system token：${systemTokens}`,
  "",
  "| 题号 | 类别 | 问题 | 本地块 | 远端候选/入选 | 总 token | 总字符 | 主要命中 |",
  "| --- | --- | --- | ---: | ---: | ---: | ---: | --- |",
  ...clean.map((item) => `| ${item.id} | ${item.category} | ${item.question.replace(/\|/g, "\\|")} | ${item.localCount} | ${item.remoteCandidateCount}/${item.remoteSelectedCount} | ${item.totalTokens} | ${item.totalChars} | ${item.chunks.slice(0, 5).map((chunk) => chunk.locator.replace(/\|/g, "\\|")).join("；")} |`),
  "",
].join("\n");
await writeFile(path.join(docsDir, `round-${round}-requests.md`), table, "utf8");
