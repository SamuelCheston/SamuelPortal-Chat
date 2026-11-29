import { hasLocale, type Locale } from "next-intl";
import { negotiateBrowserLocale } from "@/i18n/negotiate";
import { routing } from "@/i18n/routing";

export function resolveLocale(explicitLocale?: string, savedLocale?: string, acceptLanguage?: string): Locale {
  if (hasLocale(routing.locales, explicitLocale)) return explicitLocale;
  if (hasLocale(routing.locales, savedLocale)) return savedLocale;
  return negotiateBrowserLocale(acceptLanguage);
}
