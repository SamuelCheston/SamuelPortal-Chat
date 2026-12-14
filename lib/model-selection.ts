export type ModelCatalog = {
  selectable: boolean;
  defaultModel: string;
  models: string[];
};

export const ANSWER_MODEL_KEY = "samuel-portal-answer-model-v1";
const MAX_MODEL_LENGTH = 200;

export function parseModelCatalog(value: unknown): ModelCatalog | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const candidate = value as Record<string, unknown>;
  if (typeof candidate.selectable !== "boolean" || !Array.isArray(candidate.models)) return null;
  const models = [...new Set(candidate.models
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter((item) => item !== "" && item.length <= MAX_MODEL_LENGTH))];
  return {
    selectable: candidate.selectable && models.length > 0,
    defaultModel: typeof candidate.defaultModel === "string" ? candidate.defaultModel : "",
    models,
  };
}

// 清单不可用或已不含所存模型时回退到站点默认，不发送手动选择。
export function resolveAnswerModel(catalog: ModelCatalog | null, stored: string): string {
  if (!catalog?.selectable) return "";
  return catalog.models.includes(stored) ? stored : "";
}

export function loadAnswerModel(storage: Pick<Storage, "getItem">): string {
  try {
    return storage.getItem(ANSWER_MODEL_KEY)?.trim() ?? "";
  } catch {
    return "";
  }
}

export function saveAnswerModel(storage: Pick<Storage, "setItem" | "removeItem">, model: string): void {
  try {
    if (model) storage.setItem(ANSWER_MODEL_KEY, model);
    else storage.removeItem(ANSWER_MODEL_KEY);
  } catch {
    // 存储不可用时只在本次会话内生效。
  }
}
