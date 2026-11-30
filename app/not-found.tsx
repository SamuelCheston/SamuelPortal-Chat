import Link from "next/link";
import { getTranslations } from "next-intl/server";

export default async function NotFound() {
  const t = await getTranslations("NotFound");

  return (
    <main className="fallback-page">
      <div className="fallback-card">
        <p className="fallback-eyebrow">{t("eyebrow")}</p>
        <h1 className="fallback-title">{t("title")}</h1>
        <p className="fallback-text">{t("description")}</p>
        <div className="fallback-actions">
          <Link className="fallback-primary" href="/">
            {t("home")}
          </Link>
        </div>
      </div>
    </main>
  );
}
