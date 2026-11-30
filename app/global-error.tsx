"use client";

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100dvh",
          display: "grid",
          placeItems: "center",
          padding: "32px 20px",
          background: "#f4f1ea",
          color: "#17211d",
          fontFamily: "Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
        }}
      >
        <main style={{ width: "min(560px, 100%)" }}>
          <p style={{ margin: "0 0 8px", color: "#1f6b4f", fontSize: 10, fontWeight: 700, letterSpacing: "0.17em" }}>
            {"SAMUEL'S PERSONAL PORTAL"}
          </p>
          <h1 style={{ margin: "0 0 14px", fontFamily: "Georgia, serif", fontSize: 38, fontWeight: 500, lineHeight: 1.2 }}>
            The portal could not load.
          </h1>
          <p style={{ margin: "0 0 10px", color: "#65716a", fontSize: 15, lineHeight: 1.75 }}>
            Something failed before the page could start. Try again, or come back in a moment.
          </p>
          <p style={{ margin: "0 0 24px", color: "#65716a", fontSize: 14, lineHeight: 1.7 }}>
            页面在启动前出错了。可以重试，或稍后再来。
          </p>
          <button
            type="button"
            onClick={reset}
            style={{
              minHeight: 42,
              padding: "0 20px",
              border: 0,
              borderRadius: 10,
              background: "#1f6b4f",
              color: "#ffffff",
              font: "inherit",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Try again / 重试
          </button>
        </main>
      </body>
    </html>
  );
}
