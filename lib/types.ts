import type { UIMessage } from "ai";

export type ChatUIMessage = UIMessage<{ interrupted?: boolean; retryOf?: string }>;

export type ModelApiConfig = {
  baseUrl: string;
  apiKey: string;
  model: string;
  temperature: number | null;
  maxOutputTokens: number | null;
};

export type ReferenceSource = {
  url: string;
  title: string;
  context: string;
  documentId: string;
  tokens: string[];
};

export type ReferenceChunk = {
  id: string;
  documentId: string;
  title: string;
  url?: string;
  publishedAt?: string;
  locator: string;
  content: string;
  keywords?: string;
  lang?: string;
  status?: string;
  tokens: string[];
};
