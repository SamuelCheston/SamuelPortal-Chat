import { describe, expect, it } from "vitest";
import { createTranslator } from "next-intl";
import { routing } from "@/i18n/routing";
import { negotiateBrowserLocale } from "@/i18n/negotiate";
import { resolveLocale } from "@/i18n/resolve";
import en from "@/messages/en.json";
import zh from "@/messages/zh-CN.json";

describe("browser language negotiation", () => {
  it("selects Simplified Chinese for supported Chinese browser locales", () => {
    expect(negotiateBrowserLocale("zh-CN,zh;q=0.9")).toBe("zh-CN");
  });

  it("selects English for English browser locales", () => {
    expect(negotiateBrowserLocale("en-US,en;q=0.9")).toBe("en");
  });

  it("uses the next supported language in the preference list", () => {
    expect(negotiateBrowserLocale("fr-FR,fr;q=0.9,en;q=0.8")).toBe("en");
  });

  it("falls back to English for unsupported, missing, or malformed languages", () => {
    expect(negotiateBrowserLocale("fr-FR,fr;q=0.9")).toBe("en");
    expect(negotiateBrowserLocale("zh-TW")).toBe("en");
    expect(negotiateBrowserLocale()).toBe("en");
    expect(negotiateBrowserLocale("not a locale")).toBe("en");
  });
});

describe("manual locale persistence", () => {
  it("prefers an explicitly requested locale", () => {
    expect(resolveLocale("en", "zh-CN", "zh-CN")).toBe("en");
  });

  it("prefers a saved browser locale over browser preferences", () => {
    expect(resolveLocale(undefined, "zh-CN", "en-US")).toBe("zh-CN");
  });

  it("ignores invalid saved locales and negotiates the browser preference", () => {
    expect(resolveLocale(undefined, "fr-FR", "zh-CN")).toBe("zh-CN");
  });

  it("negotiates the browser preference when no locale was saved", () => {
    expect(resolveLocale(undefined, undefined, "en-US")).toBe("en");
  });
});

describe("i18n configuration", () => {
  it("supports Chinese and uses English as the default", () => {
    expect(routing.locales).toEqual(["zh-CN", "en"]);
    expect(routing.defaultLocale).toBe("en");
    expect(routing.localeDetection).toBe(true);
  });

  it("provides localized interface and API messages", () => {
    const english = createTranslator({ locale: "en", messages: en });
    const chinese = createTranslator({ locale: "zh-CN", messages: zh });

    expect(english("Welcome.title")).toBe("No page-hopping. Just ask.");
    expect(chinese("Welcome.title")).toBe("不必逐页浏览，直接问我");
    expect(english("Header.brand")).toBe("Samuel's Personal Portal");
    expect(chinese("Header.brand")).toBe("Samuel 的个人门户");
    expect(english("Nav.classicPortal")).toBe("Browse project archive (classic)");
    expect(chinese("Nav.classicPortal")).toBe("浏览项目档案（经典版）");
    expect(english("Chat.exportAria")).toBe("Export conversation");
    expect(chinese("Chat.exportAria")).toBe("导出对话记录");
    expect(english("Announcement.exported", { format: "JSON (.json)" })).toBe("Conversation exported as JSON (.json).");
    expect(chinese("Announcement.exported", { format: "JSON（.json）" })).toBe("对话记录已导出为 JSON（.json）。");
    expect(english("Messages.assistant")).toBe("Samuel");
    expect(chinese("Messages.assistant")).toBe("Samuel");
    expect(english("Server.busy")).toBe("The service is busy. Please try again later.");
    expect(chinese("Server.busy")).toBe("服务当前繁忙，请稍后再试。");
    expect(english("ApiSettings.save")).toBe("Save settings");
    expect(chinese("ApiSettings.save")).toBe("保存设置");
    expect(english("Health.custom")).toBe("Custom API");
    expect(chinese("Health.custom")).toBe("自定义 API");
    expect(english("PrivacyDialog.customModel")).toContain("without persistence");
    expect(chinese("PrivacyDialog.customModel")).toContain("不会持久化保存或记录");
  });

  it("keeps API settings message keys aligned across locales", () => {
    expect(Object.keys(zh.ApiSettings).sort()).toEqual(Object.keys(en.ApiSettings).sort());
    expect(Object.keys(zh.PrivacyDialog).sort()).toEqual(Object.keys(en.PrivacyDialog).sort());
    expect(Object.keys(zh.Server).sort()).toEqual(Object.keys(en.Server).sort());
  });
});
