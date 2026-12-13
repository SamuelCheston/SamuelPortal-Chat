import type { ChatUIMessage } from "@/lib/types";

import { isPyBotExperiment } from "@/lib/pybot-experiment";

export const CHAT_STORAGE_KEY = "samuel-portal-chat-v1";
const MAX_CONVERSATIONS = 30;
const MAX_MESSAGES = 80;
const MAX_STORAGE_CHARS = 1_000_000;
const MAX_TITLE_CHARS = 48;

export type AnswerRouteReceipt = { tier: "T0" | "T1" | "T2"; receipt: string };

export function parseAnswerRoute(value: unknown): AnswerRouteReceipt | undefined {
  if (!value || typeof value !== "object") return;
  const { tier, receipt } = value as Partial<AnswerRouteReceipt>;
  if ((tier === "T0" || tier === "T1" || tier === "T2") &&
      typeof receipt === "string" && receipt.length === 49 &&
      receipt.startsWith(`v1.${tier}.`) && /^[A-Za-z0-9_-]{43}$/.test(receipt.slice(6))) {
    return { tier, receipt };
  }
}

export function higherAnswerRoute(
  a?: AnswerRouteReceipt,
  b?: AnswerRouteReceipt,
): AnswerRouteReceipt | undefined {
  return a && (!b || a.tier > b.tier) ? a : b;
}

export type ChatConversation = {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: ChatUIMessage[];
  answerRoute?: AnswerRouteReceipt;
};

export type ChatHistory = {
  activeId: string;
  conversations: ChatConversation[];
};

export function messageText(message: ChatUIMessage): string {
  return message.parts
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n");
}

function cleanText(text: string): string {
  return text.replace(/\[S\d+\]/g, "").trimEnd();
}

function parseMessage(value: unknown): ChatUIMessage | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<ChatUIMessage>;
  if (
    typeof candidate.id !== "string" ||
    !candidate.id ||
    (candidate.role !== "user" && candidate.role !== "assistant") ||
    !Array.isArray(candidate.parts)
  ) {
    return null;
  }

  const experimental = candidate.role === "assistant" && isPyBotExperiment(candidate as ChatUIMessage);
  const parts: ChatUIMessage["parts"] = [];
  for (const part of candidate.parts) {
    if (!part || typeof part !== "object" || typeof part.type !== "string") continue;
    if (experimental && (part.type === "text" && typeof part.text === "string" ||
        part.type.startsWith("data-pybot-") && "data" in part && part.data && typeof part.data === "object")) {
      parts.push(part);
    } else if (part.type === "text" && typeof part.text === "string") {
      const text = part.text.slice(0, 50_000);
      const prefix = part.providerMetadata?.portal?.routeDebugPrefix;
      if (candidate.role === "assistant" && typeof prefix === "string" && prefix && text.startsWith(prefix)) {
        parts.push({
          type: "text",
          text: prefix + cleanText(text.slice(prefix.length)),
          providerMetadata: { portal: { routeDebugPrefix: prefix } },
        });
      } else {
        parts.push({ type: "text", text: cleanText(text) });
      }
    }
  }
  if (parts.length === 0) return null;
  return {
    id: candidate.id.slice(0, 128),
    role: candidate.role,
    parts,
    metadata:
      candidate.metadata?.interrupted === true
        ? { interrupted: true }
        : typeof candidate.metadata?.retryOf === "string"
          ? { retryOf: candidate.metadata.retryOf.slice(0, 128) }
          : undefined,
  };
}

function parseMessages(value: unknown): ChatUIMessage[] {
  if (!Array.isArray(value)) return [];
  return value
    .map(parseMessage)
    .filter((message): message is ChatUIMessage => message !== null)
    .slice(-MAX_MESSAGES);
}

export function createConversationId(): string {
  const random = globalThis.crypto?.randomUUID?.();
  return random || `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function titleFromMessages(messages: ChatUIMessage[], fallback = ""): string {
  const question = messages.find((message) => message.role === "user");
  const text = question ? messageText(question).replace(/\s+/g, " ").trim() : "";
  if (!text) return fallback;
  return text.length > MAX_TITLE_CHARS ? `${text.slice(0, MAX_TITLE_CHARS - 1)}…` : text;
}

export function createConversation(id: string, now = Date.now()): ChatConversation {
  return { id, title: "", createdAt: now, updatedAt: now, messages: [] };
}

function parseConversation(value: unknown): ChatConversation | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<ChatConversation>;
  if (typeof candidate.id !== "string" || !candidate.id) return null;
  const messages = parseMessages(candidate.messages);
  const createdAt =
    typeof candidate.createdAt === "number" && Number.isFinite(candidate.createdAt)
      ? candidate.createdAt
      : Date.now();
  const updatedAt =
    typeof candidate.updatedAt === "number" && Number.isFinite(candidate.updatedAt)
      ? candidate.updatedAt
      : createdAt;
  const answerRoute = parseAnswerRoute(candidate.answerRoute);
  const title = typeof candidate.title === "string" ? candidate.title.trim() : "";
  return {
    id: candidate.id.slice(0, 128),
    title: title ? title.slice(0, 120) : titleFromMessages(messages),
    createdAt,
    updatedAt,
    messages,
    ...(answerRoute && { answerRoute }),
  };
}

export function emptyChatHistory(): ChatHistory {
  const conversation = createConversation(createConversationId());
  return { activeId: conversation.id, conversations: [conversation] };
}

export function loadChatHistory(storage: Storage): ChatHistory {
  const raw = storage.getItem(CHAT_STORAGE_KEY);
  if (!raw) return emptyChatHistory();
  try {
    return parseChatHistory(JSON.parse(raw));
  } catch {
    return emptyChatHistory();
  }
}

export function parseChatHistory(value: unknown): ChatHistory {
  try {
    const parsed = value as {
      version?: unknown;
      messages?: unknown;
      activeId?: unknown;
      conversations?: unknown;
    };

    // Version 1 stored a single conversation. Promote it instead of dropping it.
    if (parsed.version === 1) {
      const messages = parseMessages(parsed.messages);
      if (messages.length === 0) return emptyChatHistory();
      const now = Date.now();
      const conversation: ChatConversation = {
        id: createConversationId(),
        title: titleFromMessages(messages),
        createdAt: now,
        updatedAt: now,
        messages,
      };
      return { activeId: conversation.id, conversations: [conversation] };
    }

    if (parsed.version !== 2 || !Array.isArray(parsed.conversations)) {
      return emptyChatHistory();
    }

    const conversations = parsed.conversations
      .map(parseConversation)
      .filter((conversation): conversation is ChatConversation => conversation !== null)
      .slice(0, MAX_CONVERSATIONS);
    if (conversations.length === 0) return emptyChatHistory();

    const activeId = conversations.some((conversation) => conversation.id === parsed.activeId)
      ? String(parsed.activeId)
      : conversations[0].id;
    return { activeId, conversations };
  } catch {
    return emptyChatHistory();
  }
}

export function saveChatHistory(storage: Storage, history: ChatHistory): boolean {
  let saved: ChatConversation[] = [];
  try {
    saved = loadChatHistory(storage).conversations;
  } catch {
    // Persist the current conversation even if reading the previous copy fails.
  }
  const all = history.conversations
    .filter((conversation) => conversation.messages.length > 0 || conversation.id === history.activeId)
    .map((conversation) => {
      const stored = saved.find((previous) => previous.id === conversation.id);
      return {
        ...conversation,
        messages: conversation.messages.slice(-MAX_MESSAGES),
        answerRoute: higherAnswerRoute(stored?.answerRoute, conversation.answerRoute),
      };
    })
    .sort((a, b) => b.updatedAt - a.updatedAt);

  let conversations = all.slice(0, MAX_CONVERSATIONS);
  const active = all.find((conversation) => conversation.id === history.activeId);
  if (active && !conversations.some((conversation) => conversation.id === active.id)) {
    conversations = [...conversations.slice(0, MAX_CONVERSATIONS - 1), active];
  }

  const activeId = active ? active.id : conversations[0]?.id ?? "";
  if (!activeId) return false;

  let payload = JSON.stringify({ version: 2, activeId, conversations });

  // Drop the least recently used conversation first, never the active one.
  while (payload.length > MAX_STORAGE_CHARS && conversations.length > 1) {
    let oldestIndex = -1;
    let oldestAt = Number.POSITIVE_INFINITY;
    conversations.forEach((conversation, index) => {
      if (conversation.id !== activeId && conversation.updatedAt < oldestAt) {
        oldestAt = conversation.updatedAt;
        oldestIndex = index;
      }
    });
    if (oldestIndex === -1) break;
    conversations.splice(oldestIndex, 1);
    payload = JSON.stringify({ version: 2, activeId, conversations });
  }

  if (payload.length > MAX_STORAGE_CHARS) return false;

  try {
    storage.setItem(CHAT_STORAGE_KEY, payload);
    return true;
  } catch {
    return false;
  }
}

export function clearChatHistory(storage: Storage): void {
  try {
    storage.removeItem(CHAT_STORAGE_KEY);
  } catch {
    // Storage can be unavailable in privacy modes; in-memory state still clears.
  }
}
