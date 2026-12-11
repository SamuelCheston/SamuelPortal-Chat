"use client";

import { useContext, useState, useTransition } from "react";
import CheckRounded from "@mui/icons-material/CheckRounded";
import LanguageRounded from "@mui/icons-material/LanguageRounded";
import { IconButton, ListItemText, Menu, MenuItem, Tooltip } from "@mui/material";
import { useLocale, useTranslations } from "next-intl";
import { LOCALE_COOKIE, LOCALE_COOKIE_MAX_AGE } from "@/lib/locale";

import { LocaleSelection, type PortalLocale } from "@/lib/locale-selection";

const LANGUAGES = [
  { locale: "en", label: "English" },
  { locale: "zh-CN", label: "简体中文" },
] as const;

function saveLocale(locale: string) {
  document.cookie = `${LOCALE_COOKIE}=${locale}; Path=/; Max-Age=${LOCALE_COOKIE_MAX_AGE}; SameSite=Lax`;
}

export function LanguageSwitcher() {
  const t = useTranslations("Language");
  const locale = useLocale();
  const updateLocale = useContext(LocaleSelection);
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
  const [pending, startTransition] = useTransition();

  const selectLanguage = (nextLocale: PortalLocale) => {
    setAnchorEl(null);
    if (nextLocale === locale) return;
    saveLocale(nextLocale);
    startTransition(() => {
      if (updateLocale) updateLocale(nextLocale);
      else window.location.reload();
    });
  };

  return (
    <>
      <Tooltip title={t("label")}>
        <IconButton
          aria-label={t("label")}
          aria-haspopup="menu"
          aria-expanded={Boolean(anchorEl)}
          aria-controls={anchorEl ? "language-menu" : undefined}
          onClick={(event) => setAnchorEl(event.currentTarget)}
          disabled={pending}
          sx={{ width: { xs: 40, sm: 44 }, height: { xs: 40, sm: 44 }, color: "primary.main" }}
        >
          <LanguageRounded />
        </IconButton>
      </Tooltip>
      <Menu
        id="language-menu"
        anchorEl={anchorEl}
        open={Boolean(anchorEl)}
        onClose={() => setAnchorEl(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
      >
        {LANGUAGES.map((language) => (
          <MenuItem key={language.locale} selected={language.locale === locale} onClick={() => selectLanguage(language.locale)}>
            <ListItemText>{language.label}</ListItemText>
            {language.locale === locale && <CheckRounded fontSize="small" sx={{ ml: 2 }} />}
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}
