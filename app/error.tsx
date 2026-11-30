"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations("ErrorPage");

  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="fallback-page">
      <div className="fallback-card">
        <p className="fallback-eyebrow">{t("eyebrow")}</p>
        <h1 className="fallback-title">{t("title")}</h1>
        <p className="fallback-text">{t("description")}</p>
        <div className="fallback-actions">
          <button type="button" className="fallback-primary" onClick={reset}>
            {t("retry")}
          </button>
          <Link className="fallback-secondary" href="/">
            {t("home")}
          </Link>
        </div>
      </div>
    </main>
  );
}
