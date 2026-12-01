import { messageText } from "@/lib/chat-storage";
import type { ChatUIMessage } from "@/lib/types";

export function findMessageMatches(messages: ChatUIMessage[], query: string): string[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [];
  return messages
    .filter((message) => !message.metadata?.retryOf)
    .filter((message) => messageText(message).toLocaleLowerCase().includes(needle))
    .map((message) => message.id);
}
