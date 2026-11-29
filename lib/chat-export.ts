import { messageText } from "@/lib/chat-storage";
import type { ChatUIMessage } from "@/lib/types";

export type ChatExportFormat = "markdown" | "json";

export type ChatExportLabels = {
  title: string;
  exportedAt: string;
  you: string;
  assistant: string;
  retryDivider: string;
  incomplete: string;
};

export function createChatExport(
  messages: ChatUIMessage[],
  format: ChatExportFormat,
  labels: ChatExportLabels,
  exportedAt = new Date(),
): string {
  if (format === "json") {
    return `${JSON.stringify({ version: 1, exportedAt: exportedAt.toISOString(), messages }, null, 2)}\n`;
  }

  const sections = [
    `# ${labels.title}`,
    `**${labels.exportedAt}:** ${exportedAt.toISOString()}`,
  ];

  for (const message of messages) {
    if (message.metadata?.retryOf) {
      sections.push(`---\n\n> ${labels.retryDivider}`);
      continue;
    }

    const role = message.role === "user" ? labels.you : labels.assistant;
    const content = [`## ${role}`, messageText(message)].filter(Boolean).join("\n\n");
    sections.push(content);

    if (message.metadata?.interrupted) {
      sections.push(`> ${labels.incomplete}`);
    }
  }

  return `${sections.join("\n\n")}\n`;
}

export function downloadChatExport(
  messages: ChatUIMessage[],
  format: ChatExportFormat,
  labels: ChatExportLabels,
  exportedAt = new Date(),
): void {
  const content = createChatExport(messages, format, labels, exportedAt);
  const extension = format === "markdown" ? "md" : "json";
  const timestamp = exportedAt.toISOString().replace(/[:.]/g, "-");
  const blob = new Blob([content], {
    type: format === "markdown" ? "text/markdown;charset=utf-8" : "application/json;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `samuel-portal-chat-${timestamp}.${extension}`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}
