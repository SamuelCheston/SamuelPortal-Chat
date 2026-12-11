import { createUIMessageStream, createUIMessageStreamResponse, streamText, toUIMessageStream, convertToModelMessages } from "ai";
import { createTranslator, type Locale } from "next-intl";
import { getModel, isMockModelEnabled } from "@/lib/model";
import { generationParameters, hasCustomModelConfig } from "@/lib/model-config";
import { buildReferenceContext, buildSystemPrompt } from "@/lib/prompt";
import { trimHistoryMessages } from "@/lib/context-budget";
import { vicarReasoningOptions, type VicarReasoningEffort } from "@/lib/vicar-reasoning";
import type { FixedSkill } from "@/lib/skill";
import type { ChatUIMessage, ModelApiConfig, ReferenceChunk } from "@/lib/types";

function mockAnswer(question: string, hasReferences: boolean, t: ReturnType<typeof createTranslator>): string {
  if (!hasReferences) return t("noEvidence");
  return t("answer", { question: question.slice(0, 80) });
}

function waitForMockChunk(signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(false);
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve(true);
    }, 180);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export async function createChatResponse({
  messages,
  question,
  chunks,
  locale,
  signal,
  skill,
  modelConfig,
  reasoningEffort,
}: {
  messages: ChatUIMessage[];
  question: string;
  chunks: ReferenceChunk[];
  locale: Locale;
  signal: AbortSignal;
  skill: FixedSkill;
  modelConfig?: ModelApiConfig;
  reasoningEffort?: VicarReasoningEffort;
}): Promise<Response> {
  const catalog = (await import(`@/messages/${locale}.json`)).default;
  const tMock = createTranslator({ locale, messages: catalog, namespace: "Mock" });
  const tServer = createTranslator({ locale, messages: catalog, namespace: "Server" });
  const generationFailed = tServer("generationFailed");
  const mock = isMockModelEnabled() && !hasCustomModelConfig(modelConfig);
  const model = mock ? undefined : getModel(modelConfig);
  const history = trimHistoryMessages(messages.slice(0, -1));
  const modelMessages = mock ? [] : await convertToModelMessages(history);
  const result = model
    ? streamText({
        model,
        system: buildSystemPrompt(skill),
        messages: [
          ...modelMessages,
          { role: "user", content: buildReferenceContext(chunks, question) },
        ],
        ...generationParameters(modelConfig),
        providerOptions: vicarReasoningOptions(reasoningEffort, modelConfig),
        abortSignal: signal,
      })
    : undefined;

  const stream = createUIMessageStream<ChatUIMessage>({
    originalMessages: messages,
    onError: () => generationFailed,
    execute: async ({ writer }) => {
      writer.write({ type: "start" });
      if (!result) {
        const text = mockAnswer(question, chunks.length > 0, tMock);
        const id = "answer";
        writer.write({ type: "text-start", id });
        if (mock && chunks.length > 0) {
          for (let offset = 0; offset < text.length; offset += 18) {
            if (!await waitForMockChunk(signal)) {
              writer.write({ type: "text-end", id });
              return;
            }
            writer.write({ type: "text-delta", id, delta: text.slice(offset, offset + 18) });
          }
        } else {
          writer.write({ type: "text-delta", id, delta: text });
        }
        writer.write({ type: "text-end", id });
        writer.write({ type: "finish", finishReason: "stop" });
        return;
      }
      writer.merge(
        toUIMessageStream({
          stream: result.stream,
          sendStart: false,
          sendFinish: true,
          onError: () => generationFailed,
        }),
      );
    },
  });

  return createUIMessageStreamResponse({
    stream,
    headers: { "Cache-Control": "no-store" },
  });
}
