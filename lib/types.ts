import type { UIMessage } from "ai";

export type ChatUIMessage = UIMessage<{ interrupted?: boolean; retryOf?: string }>;

export type ReferenceChunk = {
  id: string;
  documentId: string;
  title: string;
  url?: string;
  publishedAt?: string;
  locator: string;
  content: string;
  keywords?: string;
  tokens: string[];
};
