import type { UIMessage } from "ai";

import type { PyBotEvents } from "@/lib/pybot-experiment";

export type ChatUIMessage = UIMessage<{ interrupted?: boolean; retryOf?: string }, PyBotEvents & {
  "improvement-answer": unknown;
  "answer-route": unknown;
}>;
