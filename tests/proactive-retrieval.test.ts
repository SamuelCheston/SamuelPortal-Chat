import { describe, expect, it, vi } from "vitest";
import { buildProactiveQueries, filterGenericRemoteChunks, needsProactiveReferences, selectLocalEvidence, selectProactiveChunks } from "@/lib/proactive-retrieval";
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

  it("does not let our own research notes suppress external retrieval", () => {
    const note = chunk({
      id: "note",
      documentId: "generated-samuelportal-chat.docs.en",
      title: "2.1 What each request actually carries",
      locator: "2.1 What each request actually carries",
      url: "https://github.com/SamuelCheston/SamuelPortal-Chat/blob/main/docs/research/2026-11-30-prompt-token-budget/README.md",
      content: "Open WebUI forwards tool definitions and prior tool results on every request.",
    });
    const question = "Open WebUI 的系统提示为什么重？";
    expect(needsProactiveReferences(question, [note])).toBe(true);
    expect(selectLocalEvidence(question, [note])).toEqual([]);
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

  it("widens the evidence budget for a question that enumerates a range", () => {
    const scribe = [chunk({
      id: "scribe",
      documentId: "project-further",
      locator: "Scribe",
      content: "定位：惰性迁移。项目入口：[仓库](https://github.com/CoreMatch/Scribe)。",
    })];
    const roadmap = Array.from({ length: 8 }, (_, index) => chunk({
      id: `m${index}`,
      documentId: "scribe-roadmap",
      locator: `M${index} 阶段`,
      url: "https://raw.githubusercontent.com/CoreMatch/Scribe/main/docs/roadmap.md",
      content: `M${index} 阶段说明。`,
    }));
    const selected = selectProactiveChunks("Scribe 的 roadmap 里 M0–M7 各自做到哪一步？", scribe, roadmap);
    expect(selected.map(({ id }) => id).sort()).toEqual(["m0", "m1", "m2", "m3", "m4", "m5", "m6", "m7"]);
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

  it("matches an external product by its individual terms instead of a prefix key", () => {
    const redis = chunk({
      id: "redis",
      locator: "redis/redis README",
      url: "https://github.com/redis/redis",
      content: "Redis persistence.",
    });
    const windows = chunk({
      id: "windows",
      locator: "Redis for Windows",
      url: "https://github.com/tporadowski/redis",
      content: "Redis for Windows.",
    });
    const noise = chunk({
      id: "noise",
      locator: "Why Cascade",
      url: "https://github.com/CoreMatch/Cascade",
      content: "Cascade routes connections.",
    });
    const kept = filterGenericRemoteChunks("Redis 的 RDB 和 AOF 持久化有什么区别？", [], [redis, windows, noise]);
    expect(kept.map(({ id }) => id).sort()).toEqual(["redis", "windows"]);
  });

  it("keeps a product repository whose name carries the product term", () => {
    const own = chunk({
      id: "jenkins",
      locator: "Official Jenkins Docker image",
      url: "https://github.com/jenkinsci/docker",
      content: "Jenkins Docker image.",
    });
    const noise = chunk({
      id: "noise",
      locator: "Why Armorial",
      url: "https://github.com/CoreMatch/Armorial-Core",
      content: "Armorial identity core.",
    });
    const kept = filterGenericRemoteChunks("Docker 容器网络是怎么工作的？", [], [own, noise]);
    expect(kept.map(({ id }) => id)).toEqual(["jenkins"]);
  });
});

describe("local evidence selection", () => {
  const noise = [
    chunk({
      id: "projects",
      documentId: "projects",
      locator: "MatchCore · Minecraft",
      content: "Minecraft 客户端与服务器集成、玩家工作流。",
    }),
    chunk({
      id: "ecosystems",
      documentId: "ecosystems",
      locator: "MatchCore 生态全景",
      content: "身份服务与容器化的服务器软件。",
    }),
  ];

  it("drops local fragments when the question is about an external product absent from local evidence", () => {
    expect(selectLocalEvidence("Kubernetes 调度器是怎么工作的？", noise)).toEqual([]);
    expect(selectLocalEvidence("Redis 的 RDB 和 AOF 持久化有什么区别？", noise)).toEqual([]);
  });

  it("keeps local evidence for paraphrased project questions with no external subject", () => {
    expect(selectLocalEvidence("负责身份与授权的核心服务是什么？", noise)).toEqual(noise);
    expect(selectLocalEvidence("皮肤上传之后是怎么保存和预览的？", noise)).toEqual(noise);
  });

  it("keeps local evidence when the question names a project that also appears in local evidence", () => {
    const local = [
      chunk({
        id: "winner",
        documentId: "project-further",
        locator: "WinnerProxy",
        content: "Minecraft 登录请求按账号来源把 hasJoined 与 profile 分发到 Armorial 或 Mojang。",
      }),
    ];
    expect(selectLocalEvidence("Minecraft 登录请求是怎么分给 Mojang 或自建身份服务的？", local)).toEqual(local);
  });
});

describe("lowercase external entities", () => {
  const noise = [
    chunk({
      id: "projects",
      documentId: "projects",
      locator: "Project map",
      content: "Minecraft clients and servers.",
    }),
  ];

  it("recognizes lower-case infrastructure names as external subjects", () => {
    expect(selectLocalEvidence("k8s 调度器是怎么工作的？", noise)).toEqual([]);
    expect(selectLocalEvidence("redis 的 rdb 和 aof 有什么区别？", noise)).toEqual([]);
    expect(selectLocalEvidence("docker 容器网络是怎么工作的？", noise)).toEqual([]);
  });

  it("keeps ordinary lower-case English words as query words", () => {
    const welcome = [
      chunk({
        id: "welcome",
        documentId: "welcome",
        locator: "Privacy and conversation history",
        content: "Conversation history stays in the browser.",
      }),
    ];
    expect(selectLocalEvidence("session 存在哪？", welcome)).toEqual(welcome);
    expect(selectLocalEvidence("皮肤 upload 流程是什么？", welcome)).toEqual(welcome);
  });

  it("does not treat mobile platform words as an external entity", () => {
    const desktop = [
      chunk({
        id: "client",
        documentId: "projects",
        locator: "MatchCoreArena-Client (player client)",
        content: "Player-facing MatchCoreArena desktop client built with Wails.",
      }),
    ];
    expect(selectLocalEvidence("你有没有开发 iOS 或 Android 原生 App？", desktop)).toEqual(desktop);
  });

  it("keeps a multi-word external product separate from unrelated local words", () => {
    const local = [
      chunk({
        id: "cascade",
        documentId: "cascade",
        locator: "Cascade contract",
        content: "The open trust mode needs no client certificates.",
      }),
      chunk({
        id: "cupbearer",
        documentId: "cupbearer",
        locator: "Cupbearer-WebUI deployment console",
        content: "Deployment console for supervisors.",
      }),
    ];
    const question = "Open WebUI 的系统提示为什么重？";
    expect(needsProactiveReferences(question, local)).toBe(true);
    expect(selectLocalEvidence(question, local)).toEqual([]);
  });

  it("keeps only the matching repository for a multi-word external product", () => {
    const open = chunk({ id: "open", locator: "open-webui README", url: "https://github.com/open-webui/open-webui", content: "Open WebUI docs" });
    const cupbearer = chunk({ id: "cupbearer", locator: "Cupbearer-WebUI README", url: "https://github.com/CoreMatch/Cupbearer-WebUI", content: "Deployment console" });
    const otherWebui = chunk({ id: "webui", locator: "webui-dev README", url: "https://github.com/webui-dev/webui", content: "WebUI library" });
    const kept = filterGenericRemoteChunks("Open WebUI 的系统提示为什么重？", [], [open, cupbearer, otherWebui]);
    expect(kept.map(({ id }) => id)).toEqual(["open"]);
  });

  it("matches remote repositories for lower-case entities, including the k8s alias", () => {
    const kubernetes = chunk({
      id: "kubernetes",
      locator: "Kubernetes README",
      url: "https://github.com/kubernetes/kubernetes",
      content: "Kubernetes documentation.",
    });
    const redis = chunk({
      id: "redis",
      locator: "redis README",
      url: "https://github.com/redis/redis",
      content: "Redis documentation.",
    });
    const docker = chunk({
      id: "docker",
      locator: "docker compose README",
      url: "https://github.com/docker/compose",
      content: "Docker Compose documentation.",
    });
    const unrelated = chunk({
      id: "noise",
      locator: "Why Cascade",
      url: "https://github.com/CoreMatch/Cascade",
      content: "Cascade routes connections.",
    });
    expect(filterGenericRemoteChunks("k8s 调度器是怎么工作的？", noise, [kubernetes, unrelated]).map(({ id }) => id)).toEqual(["kubernetes"]);
    expect(filterGenericRemoteChunks("redis 的 rdb 和 aof 有什么区别？", noise, [redis, unrelated]).map(({ id }) => id)).toEqual(["redis"]);
    expect(filterGenericRemoteChunks("docker 容器网络是怎么工作的？", noise, [docker, unrelated]).map(({ id }) => id)).toEqual(["docker"]);
  });
});
