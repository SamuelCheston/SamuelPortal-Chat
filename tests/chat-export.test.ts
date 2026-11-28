import { describe, expect, it } from "vitest";
import { createChatExport, type ChatExportLabels } from "@/lib/chat-export";
import type { ChatUIMessage } from "@/lib/types";

const labels: ChatExportLabels = {
  title: "对话记录导出",
  exportedAt: "导出时间",
  you: "你",
  assistant: "门户助手",
  retryDivider: "重新回答上一题，旧内容已保留",
  incomplete: "内容可能不完整",
  sources: "回答来源",
  sourceLocation: "定位",
  sourcePublishedAt: "发布日期",
  sourceExcerpt: "资料片段",
  sourceUrl: "原始资料",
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
    parts: [
      { type: "text", text: "只保存在浏览器。[S1]\n\n可以导出。" },
      {
        type: "data-sources",
        id: "sources",
        data: [{
          id: "S1",
          title: "隐私说明",
          locator: "content/references/welcome.md",
          excerpt: "历史仅存此浏览器。\n导出在本地完成。",
          url: "https://example.com/privacy",
          publishedAt: "2026-11-29",
        }],
      },
    ],
    metadata: { interrupted: true },
  },
];

const exportedAt = new Date("2026-11-29T02:30:00.000Z");

describe("chat export", () => {
  it("creates a readable Markdown transcript with sources and status", () => {
    const markdown = createChatExport(messages, "markdown", labels, exportedAt);

    expect(markdown).toContain("# 对话记录导出");
    expect(markdown).toContain("**导出时间:** 2026-11-29T02:30:00.000Z");
    expect(markdown).toContain("## 你\n\n对话保存在哪里？\n可以导出吗？");
    expect(markdown).toContain("> 重新回答上一题，旧内容已保留");
    expect(markdown).toContain("## 门户助手\n\n只保存在浏览器。[S1]");
    expect(markdown).toContain("> 内容可能不完整");
    expect(markdown).toContain("### 回答来源");
    expect(markdown).toContain("#### [S1] 隐私说明");
    expect(markdown).toContain("**定位:** content/references/welcome.md");
    expect(markdown).toContain("**发布日期:** 2026-11-29");
    expect(markdown).toContain("**原始资料:** https://example.com/privacy");
    expect(markdown).toContain("历史仅存此浏览器。\n导出在本地完成。");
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
