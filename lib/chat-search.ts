import { messageText, type ChatConversation } from "@/lib/chat-storage";
import type { ChatUIMessage } from "@/lib/types";

export function findMessageMatches(messages: ChatUIMessage[], query: string): string[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [];
  return messages
    .filter((message) => !message.metadata?.retryOf)
    .filter((message) => messageText(message).toLocaleLowerCase().includes(needle))
    .map((message) => message.id);
}

export function filterConversations(conversations: ChatConversation[], query: string): ChatConversation[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return conversations;
  return conversations.filter((conversation) => {
    if (conversation.title.toLocaleLowerCase().includes(needle)) return true;
    return conversation.messages.some(
      (message) => !message.metadata?.retryOf && messageText(message).toLocaleLowerCase().includes(needle),
    );
  });
}
