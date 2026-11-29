import { describe, expect, it } from "vitest";
import { createChatExport, type ChatExportLabels } from "@/lib/chat-export";
import type { ChatUIMessage } from "@/lib/types";

const labels: ChatExportLabels = {
  title: "对话记录导出",
  exportedAt: "导出时间",
  you: "你",
  assistant: "Samuel",
  retryDivider: "重新回答上一题，旧内容已保留",
  incomplete: "内容可能不完整",
};

const messages: ChatUIMessage[] = [
  { id: "u1", role: "user", parts: [{ type: "text", text: "对话保存在哪里？\n可以导出吗？" }] },
  {
    id: "retry",
    role: "user",
    parts: [{ type: "text", text: "内部重试标记" }],
    metadata: { retryOf: "u1" },
  },
  {
    id: "a1",
    role: "assistant",
    parts: [{ type: "text", text: "只保存在浏览器。\n\n可以导出。" }],
    metadata: { interrupted: true },
  },
];

const exportedAt = new Date("2026-11-29T02:30:00.000Z");

describe("chat export", () => {
  it("creates a readable Markdown transcript without a source appendix", () => {
    const markdown = createChatExport(messages, "markdown", labels, exportedAt);

    expect(markdown).toContain("# 对话记录导出");
    expect(markdown).toContain("**导出时间:** 2026-11-29T02:30:00.000Z");
    expect(markdown).toContain("## 你\n\n对话保存在哪里？\n可以导出吗？");
    expect(markdown).toContain("> 重新回答上一题，旧内容已保留");
    expect(markdown).toContain("## Samuel\n\n只保存在浏览器。\n\n可以导出。");
    expect(markdown).toContain("> 内容可能不完整");
    expect(markdown).not.toContain("回答来源");
    expect(markdown).not.toContain("内部重试标记");
    expect(markdown.endsWith("\n")).toBe(true);
  });

  it("exports complete message data as JSON without altering metadata", () => {
    const json = createChatExport(messages, "json", labels, exportedAt);
    const parsed = JSON.parse(json);

    expect(parsed).toEqual({ version: 1, exportedAt: exportedAt.toISOString(), messages });
    expect(json.endsWith("\n")).toBe(true);
  });

  it("creates a valid empty transcript", () => {
    const json = createChatExport([], "json", labels, exportedAt);
    const markdown = createChatExport([], "markdown", labels, exportedAt);

    expect(JSON.parse(json).messages).toEqual([]);
    expect(markdown).toBe("# 对话记录导出\n\n**导出时间:** 2026-11-29T02:30:00.000Z\n");
  });
});
