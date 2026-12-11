import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildSystemPrompt, SYSTEM_PROMPT } from "@/lib/prompt";
import { parseFixedSkill } from "@/lib/skill";

const validSkill = `---
name: portal-fixed
description: 固定技能测试
---

# 固定规则

先给结论，再讲必要上下文。`;

describe("fixed skill", () => {
  it("parses frontmatter and instructions", () => {
    expect(parseFixedSkill(validSkill)).toEqual({
      name: "portal-fixed",
      description: "固定技能测试",
      instructions: "# 固定规则\n\n先给结论，再讲必要上下文。",
    });
  });

  it("rejects missing frontmatter and empty instructions", () => {
    expect(() => parseFixedSkill("直接写规则")).toThrow("INVALID_SKILL_FRONTMATTER");
    expect(() => parseFixedSkill("---\nname: portal-fixed\ndescription: test\n---\n")).toThrow("EMPTY_SKILL_INSTRUCTIONS");
  });

  it("rejects invalid names and oversized descriptions", () => {
    expect(() => parseFixedSkill(validSkill.replace("name: portal-fixed", "name: ../escape"))).toThrow("INVALID_SKILL_NAME");
    expect(() => parseFixedSkill(validSkill.replace("description: 固定技能测试", `description: ${"x".repeat(1_025)}`))).toThrow("INVALID_SKILL_DESCRIPTION");
  });

  it("loads the project skill file through the same parser", async () => {
    const raw = await readFile(path.join(process.cwd(), "content", "skills", "portal-fixed", "SKILL.md"), "utf8");
    const skill = parseFixedSkill(raw);
    expect(skill.name).toBe("portal-fixed");
    expect(skill.instructions).not.toContain("多轮检索");
    expect(skill.instructions).not.toContain("直接给仓库或文档链接");
    expect(skill.instructions).not.toContain("不得用一句“我这里还没有公开这方面的介绍”");
    expect(skill.instructions).not.toContain("不得用一句话");
    expect(skill.instructions).not.toContain("## 事实边界");
    expect(skill.instructions).not.toContain("外部产品/项目的问题");
    expect(skill.instructions).not.toContain("用访客的语言作答");
    expect(skill.instructions).not.toContain("needs-translation");
    expect(skill.instructions).toContain("status: temporary");
    expect(skill.instructions).not.toContain("不要求访客核查");
    expect(skill.instructions).not.toContain("不把简单问题扩成证据清单");
    // 回答协议只归系统提示一处；Skill 再抄一遍就会和系统提示的口径互相拉扯。
    expect(skill.instructions).toContain("像主人面对面介绍作品");
    expect(skill.instructions).not.toContain("有资料时：整体答不全");
    expect(skill.instructions).not.toContain("reference_set 为空时");
    expect(skill.instructions).not.toContain("中英文资料并存时");
  });

  it("injects the fixed skill into the trusted system prompt", () => {
    const skill = parseFixedSkill(validSkill);
    const prompt = buildSystemPrompt(skill);
    expect(prompt).toContain(SYSTEM_PROMPT);
    expect(prompt).toContain("<fixed_skill>");
    expect(prompt).toContain(skill.instructions);
    expect(prompt).toContain("具体怎么组织、讲多深由你自行判断");
    expect(prompt).not.toContain("name: portal-fixed");
    expect(prompt).not.toContain("description: 固定技能测试");
  });
});
