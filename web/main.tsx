import {useEffect, useState} from "react";
import {createRoot} from "react-dom/client";
import {IntlProvider} from "use-intl";
import {ChatPortal} from "@/components/chat-portal";
import {AppThemeProvider} from "@/components/theme-provider";
import {LocaleSelection, type PortalLocale} from "@/lib/locale-selection";
import english from "@/messages/en.json";
import chinese from "@/messages/zh-CN.json";
import "./globals.css";

function Portal() {
  const [locale, setLocale] = useState<PortalLocale>(() => document.documentElement.lang === "zh-CN" ? "zh-CN" : "en");
  const messages = locale === "zh-CN" ? chinese : english;

  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = messages.Metadata.title;
  }, [locale, messages]);

  return (
    <LocaleSelection.Provider value={setLocale}>
      <IntlProvider locale={locale} messages={messages}>
        <AppThemeProvider>
          <ChatPortal />
        </AppThemeProvider>
      </IntlProvider>
    </LocaleSelection.Provider>
  );
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<Portal />);
