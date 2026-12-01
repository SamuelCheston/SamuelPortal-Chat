export type AssistantDisplayState = "content" | "streaming" | "empty";

export function getAssistantDisplayState(input: { text: string; isStreaming: boolean }): AssistantDisplayState {
  if (input.text.trim()) return "content";
  return input.isStreaming ? "streaming" : "empty";
}

export type FinishAnnouncementKey = "Announcement.emptyAnswer" | "Announcement.completed" | null;

export function getFinishAnnouncementKey(input: {
  isEmpty: boolean;
  isAbort: boolean;
  isDisconnect: boolean;
  isError: boolean;
}): FinishAnnouncementKey {
  if (input.isAbort || input.isDisconnect || input.isError) return null;
  return input.isEmpty ? "Announcement.emptyAnswer" : "Announcement.completed";
}

export function safeErrorMessage(error: unknown, fallback: string): string {
  void error;
  return fallback;
}
