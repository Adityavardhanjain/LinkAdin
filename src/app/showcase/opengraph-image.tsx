import { ImageResponse } from "next/og";

export const alt = "LinkAdin — Autonomous Technical Editorial Pipeline";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          backgroundColor: "#f7f6f3",
          color: "#1c1b19",
          padding: "56px 64px",
          fontFamily: "sans-serif",
        }}
      >
        {/* Top bar */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <div
              style={{
                width: 14,
                height: 14,
                borderRadius: 999,
                backgroundColor: "#2f7a55",
              }}
            />
            <span style={{ fontSize: 22, fontWeight: 600, color: "#2b4c7e", letterSpacing: "0.06em" }}>
              LINKADIN · PUBLIC SHOWCASE
            </span>
          </div>
          <span
            style={{
              fontSize: 18,
              color: "#57534e",
              backgroundColor: "#ffffff",
              border: "1px solid #d6d3cc",
              borderRadius: 999,
              padding: "8px 18px",
            }}
          >
            Next.js 16 · Supabase · Gemini · LinkedIn REST API
          </span>
        </div>

        {/* Center headline */}
        <div style={{ display: "flex", flexDirection: "column", gap: 20, maxWidth: 980 }}>
          <div style={{ fontSize: 64, fontWeight: 700, lineHeight: 1.08, letterSpacing: "-0.02em", color: "#1c1b19" }}>
            Autonomous Technical Editorial Pipeline
          </div>
          <div style={{ fontSize: 26, lineHeight: 1.4, color: "#57534e" }}>
            Quote-verified research dossiers, two-stage writing & independent QA, weekly GitHub project deep-dives, and SHA-256 verified LinkedIn publishing.
          </div>
        </div>

        {/* Bottom pipeline strip */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", borderTop: "1px solid #d6d3cc", paddingTop: 24 }}>
          <div style={{ display: "flex", gap: 12 }}>
            {["01 Ingest", "02 Verify Quotes", "03 Write & QA", "04 GitHub Spotlight", "05 Publish & Learn"].map((step) => (
              <span
                key={step}
                style={{
                  fontSize: 17,
                  fontWeight: 600,
                  color: "#1c1b19",
                  backgroundColor: "#e8eef7",
                  borderRadius: 8,
                  padding: "8px 14px",
                }}
              >
                {step}
              </span>
            ))}
          </div>
          <span style={{ fontSize: 20, fontWeight: 600, color: "#2b4c7e" }}>link-adin.vercel.app/showcase</span>
        </div>
      </div>
    ),
    size,
  );
}
