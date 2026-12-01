import { describe, expect, it } from "vitest";
import { filterConversations, findMessageMatches } from "@/lib/chat-search";
import type { ChatConversation } from "@/lib/chat-storage";
import type { ChatUIMessage } from "@/lib/types";

const messages: ChatUIMessage[] = [
  { id: "u1", role: "user", parts: [{ type: "text", text: "这个门户是什么？" }] },
  { id: "a1", role: "assistant", parts: [{ type: "text", text: "门户展示了我的项目和生态。" }] },
  { id: "u2", role: "user", parts: [{ type: "text", text: "Armorial 是什么？" }], metadata: { retryOf: "a1" } },
  { id: "a2", role: "assistant", parts: [{ type: "text", text: "身份核心是 Armorial。" }] },
];

const conversations: ChatConversation[] = [
  { id: "c1", title: "门户是什么", createdAt: 1, updatedAt: 2, messages: [messages[0], messages[1]] },
  { id: "c2", title: "身份核心", createdAt: 1, updatedAt: 1, messages: [messages[3]] },
];

describe("conversation search", () => {
  it("returns nothing for an empty query", () => {
    expect(findMessageMatches(messages, "")).toEqual([]);
    expect(findMessageMatches(messages, "   ")).toEqual([]);
  });

  it("matches user and assistant messages case-insensitively in order", () => {
    expect(findMessageMatches(messages, "门户")).toEqual(["u1", "a1"]);
    expect(findMessageMatches(messages, "ARMORIAL")).toEqual(["a2"]);
  });

  it("skips hidden retry rows", () => {
    expect(findMessageMatches(messages, "Armorial")).toEqual(["a2"]);
  });

  it("filters conversations by title or visible message text", () => {
    expect(filterConversations(conversations, "")).toBe(conversations);
    expect(filterConversations(conversations, "门户").map((item) => item.id)).toEqual(["c1"]);
    expect(filterConversations(conversations, "armorial").map((item) => item.id)).toEqual(["c2"]);
    expect(filterConversations(conversations, "不存在")).toEqual([]);
  });

  it("does not match hidden retry rows when filtering conversations", () => {
    const retryOnly: ChatConversation = {
      id: "c3",
      title: "无",
      createdAt: 1,
      updatedAt: 1,
      messages: [messages[2]],
    };
    expect(filterConversations([retryOnly], "Armorial")).toEqual([]);
  });
});
