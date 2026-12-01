import { describe, expect, it } from "vitest";
import { findMessageMatches } from "@/lib/chat-search";
import type { ChatUIMessage } from "@/lib/types";

const messages: ChatUIMessage[] = [
  { id: "u1", role: "user", parts: [{ type: "text", text: "这个门户是什么？" }] },
  { id: "a1", role: "assistant", parts: [{ type: "text", text: "门户展示了我的项目和生态。" }] },
  { id: "u2", role: "user", parts: [{ type: "text", text: "Armorial 是什么？" }], metadata: { retryOf: "a1" } },
  { id: "a2", role: "assistant", parts: [{ type: "text", text: "Armorial 是身份核心。" }] },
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
});
