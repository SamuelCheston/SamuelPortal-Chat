import { cookies, headers } from "next/headers";
import { getRequestConfig } from "next-intl/server";
import { LOCALE_COOKIE } from "@/lib/locale";
import { resolveLocale } from "@/i18n/resolve";

export default getRequestConfig(async ({ locale: explicitLocale }) => {
  const [requestHeaders, requestCookies] = await Promise.all([headers(), cookies()]);
  const locale = resolveLocale(
    explicitLocale,
    requestCookies.get(LOCALE_COOKIE)?.value,
    requestHeaders.get("accept-language") ?? undefined,
  );

  return {
    locale,
    messages: (await import(`../messages/${locale}.json`)).default,
  };
});
