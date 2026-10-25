"use client";

/** Last resort when the root layout itself fails. Must render its own document; no app styles here. */
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en-GB">
      <body
        style={{
          fontFamily: "system-ui, sans-serif",
          padding: "48px 16px",
          textAlign: "center",
          color: "#15171F",
          background: "#F7F5F0",
        }}
      >
        <title>Something went wrong · Funnel Aether</title>
        <h1 style={{ fontSize: 22 }}>Something went wrong</h1>
        <p>It&apos;s usually a brief connection problem. Your work is saved.</p>
        <button
          onClick={() => retry()}
          style={{
            marginTop: 16,
            height: 44,
            padding: "0 16px",
            borderRadius: 8,
            border: 0,
            background: "#0F766E",
            color: "#fff",
            fontSize: 15,
          }}
        >
          Try again
        </button>
      </body>
    </html>
  );
}
