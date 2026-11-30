import { describe, expect, it } from "vitest";
import {
  contentEcosystems,
  contentProjects,
  ecosystemRoutes,
  projectDisplayName,
  validateContentConfig,
} from "@/lib/content-config";

describe("content config", () => {
  it("is internally consistent", () => {
    expect(validateContentConfig()).toEqual([]);
  });

  it("keeps the published project catalog", () => {
    expect(contentProjects).toHaveLength(43);
    expect(new Set(contentProjects.map(({ name }) => name)).size).toBe(43);
    for (const project of contentProjects) {
      expect(project.repository).toMatch(/^https:\/\/github\.com\/[^/]+\/[^/]+$/);
      expect(project.displayName).toBeTruthy();
    }
  });

  it("keeps every ecosystem route and its display-name requirements", () => {
    expect(contentEcosystems).toHaveLength(9);
    expect(ecosystemRoutes.map(({ section }) => section)).toEqual([
      "Minecraft 皮肤站",
      "Armorial 身份生态",
      "设计系统与前端装配",
      "Minecraft 认证与账号迁移",
      "MatchCoreArena 与 Rusted Warfare",
      "部署、制品与运维",
      "门户、文档与模拟游戏",
      "门户、文档与模拟游戏",
      "MatchCore 全景",
    ]);
    expect(ecosystemRoutes[0].required).toEqual([
      "Armorial-Core（原 HRPAuth）",
      "HRPAuth-Yggdrasil-API",
      "HASkinLib",
      "Armorial-WebUI（原 HRPAuth-WebUI）",
      "HA-WebUI-SDKHandler",
    ]);
    expect(projectDisplayName("MC-Contract")).toBe("MC-Contract（原 HA-Contract）");
    expect(projectDisplayName("SamuelPortal-Classic")).toBe("SamuelPortal-Classic（原 SamuelPortal）");
  });

  it("matches shorthand queries to the expected route", () => {
    const route = (query: string) => ecosystemRoutes.find(({ pattern }) => pattern.test(query))?.section;
    expect(route("我的世界皮肤站是哪个项目")).toBe("Minecraft 皮肤站");
    expect(route("何为 Armorial")).toBe("Armorial 身份生态");
    expect(route("ci/cd 发布体系")).toBe("部署、制品与运维");
    expect(route("MatchCore 生态全景")).toBe("MatchCore 全景");
  });
});
