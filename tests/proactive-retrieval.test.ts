import { describe, expect, it, vi } from "vitest";
import { buildProactiveQueries, filterGenericRemoteChunks, needsProactiveReferences, selectProactiveChunks } from "@/lib/proactive-retrieval";
import { tokenize } from "@/lib/text";
import type { ReferenceChunk } from "@/lib/types";

vi.mock("server-only", () => ({}));

function chunk(overrides: Partial<ReferenceChunk> & Pick<ReferenceChunk, "id" | "locator" | "content">): ReferenceChunk {
  const title = overrides.title || overrides.locator;
  return {
    id: overrides.id,
    documentId: overrides.documentId || overrides.id,
    title,
    locator: overrides.locator,
    content: overrides.content,
    url: overrides.url,
    tokens: [...tokenize(title), ...tokenize(overrides.locator), ...tokenize(overrides.content)],
  };
}

describe("proactive retrieval decisions", () => {
  const local = [
    chunk({
      id: "pf",
      documentId: "project-further",
      locator: "Cupbearer-WebUI（原 HA-Services-MaintenanceView）",
      content: "定位：Cupbearer 的浏览器运维控制台宿主。进一步：提供七步初始化向导、预检、部署、回滚和状态查看。",
    }),
  ];

  it("opens proactive retrieval when the question asks for details the local chunk only names", () => {
    expect(needsProactiveReferences("Cupbearer-WebUI 首次使用向导的七步分别是什么？", local)).toBe(true);
  });

  it("opens proactive retrieval for an external product absent from local evidence", () => {
    expect(needsProactiveReferences("Open WebUI 的系统提示为什么重？", local)).toBe(true);
  });

  it("does not search for a pronoun-only ambiguous question", () => {
    expect(needsProactiveReferences("它和另一个比哪个更好？", [])).toBe(false);
  });

  it("builds a project knowledge query instead of repeating the bare question", () => {
    const queries = buildProactiveQueries("Cupbearer-WebUI 首次使用向导的七步分别是什么？", local);
    expect(queries.some((query) => query.includes("Cupbearer-WebUI knowledge"))).toBe(true);
    expect(queries.some((query) => query.includes("seven steps"))).toBe(true);
  });

  it("keeps chunks from the named project and drops unrelated repositories", () => {
    const question = "Cupbearer-WebUI 首次使用向导的七步分别是什么？";
    const relevant = chunk({
      id: "wizard",
      locator: "Wizard",
      url: "https://raw.githubusercontent.com/CoreMatch/Cupbearer-WebUI/main/knowledge/0008-bootstrap-wizard.md",
      content: "Seven steps: deploy path, environment self-check, secrets and initialization, artifact sources, preflight, execute, health confirmation.",
    });
    const unrelated = chunk({
      id: "noise",
      locator: "Why VelocityGate",
      url: "https://github.com/CoreMatch/MatchCoreArena-VelocityGate",
      content: "VelocityGate routes grouped players to registered backends.",
    });
    const selected = selectProactiveChunks(question, local, [unrelated, relevant]);
    expect(selected.map(({ id }) => id)).toEqual(["wizard"]);
  });
});

describe("generic remote trimming", () => {
  const projectChunk = chunk({
    id: "cupbearer",
    documentId: "project-further",
    locator: "Cupbearer-WebUI（原 HA-Services-MaintenanceView）",
    content: "定位：浏览器运维控制台。项目入口：[仓库](https://github.com/CoreMatch/Cupbearer-WebUI)。",
  });

  it("drops generic remote noise when the question names no project", () => {
    const noise = chunk({
      id: "noise",
      locator: "Why VelocityGate",
      url: "https://github.com/CoreMatch/MatchCoreArena-VelocityGate",
      content: "VelocityGate routes grouped players.",
    });
    expect(filterGenericRemoteChunks("你是独立开发者还是团队？", [projectChunk], [noise])).toEqual([]);
  });

  it("keeps only the named project's repository", () => {
    const own = chunk({
      id: "own",
      locator: "Wizard",
      url: "https://raw.githubusercontent.com/CoreMatch/Cupbearer-WebUI/main/knowledge/0008.md",
      content: "Wizard steps.",
    });
    const other = chunk({
      id: "other",
      locator: "Tinyvisor",
      url: "https://raw.githubusercontent.com/SamuelCheston/Tinyvisor/main/docs/ops.md",
      content: "Tinyvisor ops.",
    });
    const kept = filterGenericRemoteChunks("Cupbearer-WebUI 的七步向导是什么？", [projectChunk], [own, other]);
    expect(kept.map(({ id }) => id)).toEqual(["own"]);
  });

  it("keeps both sides of a comparison with an external project", () => {
    const armorialLocal = chunk({
      id: "armorial",
      documentId: "project-further",
      locator: "Armorial-Core（原 HRPAuth）",
      content: "定位：身份核心。项目入口：[仓库](https://github.com/CoreMatch/Armorial-Core)。",
    });
    const own = chunk({
      id: "armorial-readme",
      locator: "Why Armorial",
      url: "https://raw.githubusercontent.com/CoreMatch/Armorial-Core/main/README.md",
      content: "Armorial is an identity core.",
    });
    const external = chunk({
      id: "blessing",
      locator: "BlessingSkin",
      url: "https://raw.githubusercontent.com/bs-community/blessing-skin-server/master/README.md",
      content: "BlessingSkin is a skin site.",
    });
    const noise = chunk({
      id: "noise",
      locator: "Tinyvisor",
      url: "https://raw.githubusercontent.com/SamuelCheston/Tinyvisor/main/docs/ops.md",
      content: "Tinyvisor ops.",
    });
    const kept = filterGenericRemoteChunks("Armorial 和 BlessingSkin 有什么区别？", [armorialLocal], [own, external, noise]);
    expect(kept.map(({ id }) => id).sort()).toEqual(["armorial-readme", "blessing"]);
  });
});
