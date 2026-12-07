const DEFAULT_BASE_URL = "https://api.openai.com/v1";
const DEFAULT_MODEL = "gpt-4o-mini";

export function getChatModelTarget() {
  const apiKey = process.env.OPENAI_API_KEY?.trim() || "";
  return {
    apiKey,
    baseUrl: (process.env.OPENAI_BASE_URL?.trim() || DEFAULT_BASE_URL).replace(/\/+$/, ""),
    model: process.env.OPENAI_MODEL?.trim() || DEFAULT_MODEL,
    configured: Boolean(apiKey),
  };
}

export function getResearchModelTarget() {
  const chat = getChatModelTarget();
  const researchBaseUrl = process.env.RESEARCH_OPENAI_BASE_URL?.trim().replace(/\/+$/, "");
  const baseUrl = researchBaseUrl || chat.baseUrl;
  const apiKey = process.env.RESEARCH_OPENAI_API_KEY?.trim() || (baseUrl === chat.baseUrl ? chat.apiKey : "");
  return {
    apiKey,
    baseUrl,
    model: process.env.RESEARCH_OPENAI_MODEL?.trim() || chat.model,
    configured: Boolean(apiKey || baseUrl !== DEFAULT_BASE_URL),
  };
}
