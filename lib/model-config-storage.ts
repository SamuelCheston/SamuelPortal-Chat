import { emptyModelApiConfig, hasCustomModelConfig, sanitizeModelApiConfig } from "@/lib/model-config";
import type { ModelApiConfig } from "@/lib/types";

export const MODEL_API_STORAGE_KEY = "samuel-portal-model-api-v1";
const MAX_STORAGE_CHARS = 16_384;

export function loadBrowserModelApiConfig(storage: Storage): ModelApiConfig {
  const raw = storage.getItem(MODEL_API_STORAGE_KEY);
  if (!raw || raw.length > MAX_STORAGE_CHARS) return emptyModelApiConfig();
  try {
    const parsed = JSON.parse(raw) as { version?: unknown; config?: unknown };
    if (parsed.version !== 1) return emptyModelApiConfig();
    return sanitizeModelApiConfig(parsed.config) || emptyModelApiConfig();
  } catch {
    return emptyModelApiConfig();
  }
}

export function saveBrowserModelApiConfig(storage: Storage, config: ModelApiConfig): boolean {
  try {
    const sanitized = sanitizeModelApiConfig(config) || emptyModelApiConfig();
    if (!hasCustomModelConfig(sanitized)) {
      storage.removeItem(MODEL_API_STORAGE_KEY);
      return true;
    }
    const payload = JSON.stringify({ version: 1, config: sanitized });
    if (payload.length > MAX_STORAGE_CHARS) return false;
    storage.setItem(MODEL_API_STORAGE_KEY, payload);
    return true;
  } catch {
    return false;
  }
}

export function clearBrowserModelApiConfig(storage: Storage): void {
  try {
    storage.removeItem(MODEL_API_STORAGE_KEY);
  } catch {
    return;
  }
}
