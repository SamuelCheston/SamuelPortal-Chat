import { describe, expect, it } from "vitest";
import {
  CHAT_STORAGE_KEY,
  clearChatHistory,
  createConversation,
  loadChatHistory,
  saveChatHistory,
  titleFromMessages,
  type ChatConversation,
} from "@/lib/chat-storage";
import type { ChatUIMessage } from "@/lib/types";

class MemoryStorage implements Storage {
  private values = new Map<string, string>();
  get length() { return this.values.size; }
  clear() { this.values.clear(); }
  getItem(key: string) { return this.values.get(key) ?? null; }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  removeItem(key: string) { this.values.delete(key); }
  setItem(key: string, value: string) { this.values.set(key, value); }
}

const messages: ChatUIMessage[] = [
  { id: "u1", role: "user", parts: [{ type: "text", text: "对话保存在哪里？" }] },
  {
    id: "a1",
    role: "assistant",
    parts: [{ type: "text", text: "只保存在浏览器。" }],
    metadata: { interrupted: true },
  },
];

function conversation(id: string, thread: ChatUIMessage[], updatedAt: number): ChatConversation {
  return { id, title: titleFromMessages(thread), createdAt: 1, updatedAt, messages: thread };
}

describe("browser chat history", () => {
  it("round-trips multiple conversations and the active one", () => {
    const storage = new MemoryStorage();
    const history = {
      activeId: "c2",
      conversations: [
        conversation("c1", messages, 10),
        conversation("c2", [messages[0]], 20),
      ],
    };

    expect(saveChatHistory(storage, history)).toBe(true);
    expect(loadChatHistory(storage)).toEqual({
      activeId: "c2",
      conversations: [history.conversations[1], history.conversations[0]],
    });
  });

  it.each([
    ["a single model", "当前消息已分流到 pybot。\n\n"],
    ["a model escalation", "当前消息已分流到 pybot。\n\nescalate_model called\n\n当前消息已分流到 standard。\n\n"],
  ])("preserves the debug prefix and metadata for %s when restoring a reply", (_route, prefix) => {
    const storage = new MemoryStorage();
    const debugReply: ChatUIMessage = {
      ...messages[1],
      parts: [{
        type: "text",
        text: `${prefix}你好！`,
        providerMetadata: { portal: { routeDebugPrefix: prefix } },
      }],
    };
    const thread = conversation("c1", [messages[0], debugReply], 10);
    expect(saveChatHistory(storage, { activeId: "c1", conversations: [thread] })).toBe(true);
    expect(loadChatHistory(storage).conversations[0].messages[1]).toEqual(debugReply);
  });

  it("retains the highest signed route when an older tab saves the same conversation", () => {
    const storage = new MemoryStorage();
    const first = {
      ...conversation("c1", messages, 10),
      answerRoute: { tier: "T2" as const, receipt: `v1.T2.${"a".repeat(43)}` },
    };
    const older = {
      ...conversation("c1", messages, 5),
      answerRoute: { tier: "T0" as const, receipt: `v1.T0.${"b".repeat(43)}` },
    };
    saveChatHistory(storage, { activeId: "c1", conversations: [first] });
    saveChatHistory(storage, { activeId: "c1", conversations: [older] });
    expect(loadChatHistory(storage).conversations[0].answerRoute).toEqual(first.answerRoute);
    clearChatHistory(storage);
    expect(loadChatHistory(storage).conversations[0].answerRoute).toBeUndefined();
  });

  it("migrates the previous single-conversation format", () => {
    const storage = new MemoryStorage();
    storage.setItem(CHAT_STORAGE_KEY, JSON.stringify({
      version: 1,
      messages: [
        messages[0],
        {
          id: "a1",
          role: "assistant",
          parts: [
            { type: "text", text: "只保存在浏览器。[S1]" },
            { type: "data-sources", id: "sources", data: [{ id: "S1", title: "隐私" }] },
          ],
        },
      ],
    }));

    const loaded = loadChatHistory(storage);
    expect(loaded.conversations).toHaveLength(1);
    expect(loaded.activeId).toBe(loaded.conversations[0].id);
    expect(loaded.conversations[0].title).toBe("对话保存在哪里？");
    expect(loaded.conversations[0].messages).toEqual([
      messages[0],
      { id: "a1", role: "assistant", parts: [{ type: "text", text: "只保存在浏览器。" }], metadata: undefined },
    ]);
  });

  it("returns a fresh conversation for malformed or unsupported data", () => {
    const storage = new MemoryStorage();
    storage.setItem(CHAT_STORAGE_KEY, "not-json");
    expectFresh(loadChatHistory(storage));

    storage.setItem(CHAT_STORAGE_KEY, JSON.stringify({ version: 2, messages }));
    expectFresh(loadChatHistory(storage));

    storage.setItem(CHAT_STORAGE_KEY, JSON.stringify({ version: 99, conversations: [] }));
    expectFresh(loadChatHistory(storage));
  });

  it("keeps only the active empty conversation", () => {
    const storage = new MemoryStorage();
    const empty = createConversation("empty", 5);
    const filled = conversation("filled", messages, 6);
    const history = { activeId: "empty", conversations: [empty, filled] };

    expect(saveChatHistory(storage, history)).toBe(true);
    const loaded = loadChatHistory(storage);
    expect(loaded.activeId).toBe("empty");
    expect(loaded.conversations.map((item) => item.id)).toEqual(["filled", "empty"]);
  });

  it("caps the number of stored conversations and keeps the active one", () => {
    const storage = new MemoryStorage();
    const conversations = Array.from({ length: 35 }, (_, index) =>
      conversation(`c${index}`, [messages[0]], index),
    );
    expect(saveChatHistory(storage, { activeId: "c0", conversations })).toBe(true);

    const loaded = loadChatHistory(storage);
    expect(loaded.conversations).toHaveLength(30);
    expect(loaded.conversations.some((item) => item.id === "c0")).toBe(true);
    expect(loaded.activeId).toBe("c0");
  });

  it("builds a short title from the first question", () => {
    const longQuestion = `  ${"很长的提问".repeat(20)}  `;
    const title = titleFromMessages([{ id: "u", role: "user", parts: [{ type: "text", text: longQuestion }] }]);
    expect(title.endsWith("…")).toBe(true);
    expect(title.length).toBeLessThanOrEqual(48);
    expect(titleFromMessages([])).toBe("");
  });

  it("clears only this portal's history", () => {
    const storage = new MemoryStorage();
    saveChatHistory(storage, { activeId: "c1", conversations: [conversation("c1", messages, 1)] });
    storage.setItem("other", "keep");

    clearChatHistory(storage);

    expect(storage.getItem(CHAT_STORAGE_KEY)).toBeNull();
    expect(storage.getItem("other")).toBe("keep");
    expectFresh(loadChatHistory(storage));
  });
});

function expectFresh(history: ReturnType<typeof loadChatHistory>) {
  expect(history.conversations).toHaveLength(1);
  expect(history.conversations[0].messages).toEqual([]);
  expect(history.activeId).toBe(history.conversations[0].id);
}
