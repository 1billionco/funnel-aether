import { ImageResponse } from "next/og";

// The share card for links to the site (no fonts or images to fetch).
export const alt =
  "Funnel Aether: your whole marketing funnel in one place. AI drafts, you decide.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpengraphImage() {
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        background: "#F7F5F0",
        color: "#15171F",
        padding: 72,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
        <div
          style={{
            width: 56,
            height: 56,
            borderRadius: 28,
            background: "#0F766E",
            display: "flex",
          }}
        />
        <div style={{ fontSize: 40 }}>Funnel Aether</div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
        <div style={{ fontSize: 68, lineHeight: 1.1, maxWidth: 980 }}>
          Your whole marketing funnel in one place.
        </div>
        <div style={{ fontSize: 40, color: "#0F766E" }}>AI drafts, you decide.</div>
      </div>
      <div style={{ fontSize: 26, color: "#6B6F7B" }}>
        For small businesses in the UK and Nigeria
      </div>
    </div>,
    size,
  );
}
