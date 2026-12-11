import type { UIMessage } from "ai";

export type ChatUIMessage = UIMessage<{ interrupted?: boolean; retryOf?: string }>;
