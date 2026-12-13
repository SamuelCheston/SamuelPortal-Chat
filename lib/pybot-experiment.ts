import type { ChatUIMessage } from "@/lib/types";

export type PyBotEvents = {
  "pybot-experiment": { enabled: boolean };
  "pybot-faq": { fragment: number; text: string } | { complete: true };
  "pybot-round":
    | { round: number; area: "meta"; selected: number; module?: string }
    | { round: number; area: "end" }
    | { round: number; area: "reply" | "candidate"; candidate: number; fragment: number; text: string };
  "pybot-debug": Record<string, unknown>;
  "pybot-status": { code: string; toolCalls?: unknown };
};

export function isPyBotExperiment(message: ChatUIMessage) {
  return message.parts.some((part) => part?.type === "data-pybot-experiment" && part.data?.enabled === true);
}

// Hybrid answers carry rounds without the experiment flag.
export function hasPyBotProcess(message: ChatUIMessage) {
  return message.parts.some((part) => part?.type === "data-pybot-round" || part?.type === "data-pybot-debug" || part?.type === "data-pybot-status");
}

export function pyBotOutput(message: ChatUIMessage) {
  const faq: string[] = [];
  const rounds = new Map<number, { selected: number; reply: string[]; candidates: string[][] }>();
  const diagnostics: PyBotEvents["pybot-debug"][] = [];
  const statuses: PyBotEvents["pybot-status"][] = [];
  for (const part of message.parts) {
    switch (part.type) {
      case "data-pybot-faq":
        if ("text" in part.data) faq[part.data.fragment] = part.data.text;
        break;
      case "data-pybot-round": {
        const data = part.data;
        const round = rounds.get(data.round) ?? { selected: -1, reply: [], candidates: [] };
        rounds.set(data.round, round);
        if (data.area === "meta") {
          round.selected = data.selected;
        } else if (data.area === "reply") {
          round.reply[data.fragment] = data.text;
        } else if (data.area === "candidate") {
          const candidate = round.candidates[data.candidate] ?? [];
          candidate[data.fragment] = data.text;
          round.candidates[data.candidate] = candidate;
        }
        break;
      }
      case "data-pybot-debug":
        diagnostics.push(part.data);
        break;
      case "data-pybot-status":
        statuses.push(part.data);
        break;
    }
  }
  return { faq: faq.join(""), rounds, diagnostics, statuses };
}

export function chatRequestMessages(messages: ChatUIMessage[]) {
  const recent = messages.slice(-20);
  const visibleText = recent.map((message) => ({
    id: message.id, role: message.role,
    parts: message.parts.filter((part) => part.type === "text"),
  }));
  if (!recent.some(isPyBotExperiment)) return visibleText;

  // The display keeps the complete text. Take whole turns when constructing
  // the smaller generation window and omit assistant messages with no answer.
  const last = visibleText.at(-1);
  if (!last) return [];
  const length = (message: typeof last) => Array.from(message.parts.map((part) => part.text).join("\n")).length;
  let first = visibleText.length - 1;
  let remaining = 65_536 - length(last);
  while (first >= 2) {
    const user = visibleText[first - 2];
    const assistant = visibleText[first - 1];
    if (user.role !== "user" || assistant.role !== "assistant") break;
    const userLength = length(user);
    const answerLength = length(assistant);
    if (!userLength || !answerLength || userLength > 8192 || answerLength > 8192) break;
    remaining -= userLength + answerLength;
    if (remaining < 0) break;
    first -= 2;
  }
  return visibleText.slice(first);
}
