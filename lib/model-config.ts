import type { ModelApiConfig } from "@/lib/types";

export const DEFAULT_MODEL_TEMPERATURE = 0.2;
export const DEFAULT_MAX_OUTPUT_TOKENS = 1_200;
export const MAX_CUSTOM_OUTPUT_TOKENS = 32_000;
const MAX_BASE_URL_LENGTH = 2_048;
const MAX_API_KEY_LENGTH = 4_096;
const MAX_MODEL_LENGTH = 200;

export class InvalidModelConfigError extends Error {
  constructor() {
    super("INVALID_MODEL_CONFIG");
  }
}

export function emptyModelApiConfig(): ModelApiConfig {
  return { baseUrl: "", apiKey: "", model: "", temperature: null, maxOutputTokens: null };
}

function isPrivateIpv4(address: string): boolean {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [first, second] = parts;
  return first === 0 || first === 10 || first === 127 || first >= 224 ||
    (first === 100 && second >= 64 && second <= 127) ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168) ||
    (first === 192 && (second === 0 || second === 2)) ||
    (first === 198 && (second === 18 || second === 19 || second === 51)) ||
    (first === 203 && second === 113);
}

export function isPrivateAddress(address: string): boolean {
  const normalized = address.replace(/^\[|\]$/g, "").toLowerCase();
  if (!normalized.includes(":")) return isPrivateIpv4(normalized);
  if (normalized === "::" || normalized === "::1" || /^f[cd]/.test(normalized) || /^fe[89ab]/.test(normalized) || /^ff/.test(normalized)) {
    return true;
  }
  if (
    normalized.startsWith("64:ff9b") ||
    normalized.startsWith("100::") ||
    normalized.startsWith("2001:2:") ||
    normalized.startsWith("2001:10:") ||
    normalized.startsWith("2001:db8:") ||
    normalized.startsWith("2002:") ||
    normalized.startsWith("3fff::") ||
    normalized.startsWith("5f00::")
  ) {
    return true;
  }
  if (normalized.startsWith("::ffff:")) {
    const suffix = normalized.slice("::ffff:".length);
    if (suffix.includes(".")) return isPrivateIpv4(suffix);
    const high = Number.parseInt(suffix.split(":")[0] || "0", 16);
    const low = Number.parseInt(suffix.split(":")[1] || "0", 16);
    return isPrivateIpv4(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`);
  }
  if (normalized.startsWith("::")) {
    const suffix = normalized.slice(2);
    if (!suffix.includes(":")) return true;
    const parts = suffix.split(":");
    if (parts.length !== 2) return true;
    const high = Number.parseInt(parts[0], 16);
    const low = Number.parseInt(parts[1], 16);
    return isPrivateIpv4(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`);
  }
  return false;
}

export function isPrivateHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  return normalized === "localhost" || normalized.endsWith(".localhost") ||
    normalized.endsWith(".local") || normalized.endsWith(".internal") ||
    normalized.endsWith(".lan") || isPrivateAddress(normalized);
}

function optionalString(value: unknown, maxLength: number): string {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string" || value.length > maxLength) throw new InvalidModelConfigError();
  return value.trim();
}

function optionalNumber(value: unknown, minimum: number, maximum: number, integer = false): number | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value < minimum || value > maximum || (integer && !Number.isInteger(value))) {
    throw new InvalidModelConfigError();
  }
  return value;
}

export function sanitizeModelApiConfig(value: unknown): ModelApiConfig | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "object" || Array.isArray(value)) throw new InvalidModelConfigError();
  const candidate = value as Record<string, unknown>;
  const config: ModelApiConfig = {
    baseUrl: optionalString(candidate.baseUrl, MAX_BASE_URL_LENGTH),
    apiKey: optionalString(candidate.apiKey, MAX_API_KEY_LENGTH),
    model: optionalString(candidate.model, MAX_MODEL_LENGTH),
    temperature: optionalNumber(candidate.temperature, 0, 2),
    maxOutputTokens: optionalNumber(candidate.maxOutputTokens, 1, MAX_CUSTOM_OUTPUT_TOKENS, true),
  };
  if (config.baseUrl) {
    let url: URL;
    try {
      url = new URL(config.baseUrl);
    } catch {
      throw new InvalidModelConfigError();
    }
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || isPrivateHostname(url.hostname)) {
      throw new InvalidModelConfigError();
    }
    config.baseUrl = url.toString().replace(/\/$/, "");
  }
  return hasCustomModelConfig(config) ? config : undefined;
}

export function hasCustomModelConfig(config?: ModelApiConfig): boolean {
  return Boolean(config && (config.baseUrl || config.apiKey || config.model || config.temperature !== null || config.maxOutputTokens !== null));
}

export function generationParameters(config?: ModelApiConfig): { temperature: number; maxOutputTokens: number } {
  return {
    temperature: config?.temperature ?? DEFAULT_MODEL_TEMPERATURE,
    maxOutputTokens: config?.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
  };
}
