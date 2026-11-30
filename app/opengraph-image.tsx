import { ImageResponse } from "next/og";

export const alt = "Samuel's Personal Portal — no page-hopping, just ask";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          backgroundColor: "#f4f1ea",
          padding: "72px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 24 }}>
          <div style={{ width: 72, height: 72, borderRadius: 22, backgroundColor: "#1f6b4f" }} />
          <div
            style={{
              display: "flex",
              fontSize: 28,
              letterSpacing: 4,
              color: "#1f6b4f",
              fontFamily: "sans-serif",
            }}
          >
            PERSONAL PORTAL · AI CHAT
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
          <div style={{ display: "flex", fontSize: 78, lineHeight: 1.08, color: "#17211d", fontFamily: "serif" }}>
            No page-hopping.
          </div>
          <div style={{ display: "flex", fontSize: 78, lineHeight: 1.08, color: "#17211d", fontFamily: "serif" }}>
            Just ask.
          </div>
          <div style={{ display: "flex", marginTop: 10, fontSize: 30, color: "#65716a", fontFamily: "sans-serif" }}>
            Projects, ecosystems, and games — explained in the first person.
          </div>
        </div>
        <div style={{ display: "flex", fontSize: 24, color: "#65716a", fontFamily: "sans-serif" }}>
          Samuel · Personal Portal
        </div>
      </div>
    ),
    size,
  );
}
