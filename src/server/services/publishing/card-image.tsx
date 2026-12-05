import { ImageResponse } from "next/og";
import { truncate } from "@/lib/text";

export interface EditorialCardInput {
  pillar?: string | null;
  title: string;
  takeaway: string;
  sourceDomain?: string | null;
}

/**
 * Generates a crisp 1200x628 PNG editorial summary card using Next.js `ImageResponse`.
 * Used automatically whenever a source article lacks a usable figure/photo (or its
 * image is tiny/blocked), guaranteeing every published LinkedIn post has a clean visual.
 */
export async function renderEditorialCardPng(input: EditorialCardInput): Promise<ArrayBuffer> {
  const pillar = (input.pillar?.trim() || "TECHNICAL INSIGHT").toUpperCase();
  const title = truncate(input.title.trim(), 110);
  const takeaway = truncate(input.takeaway.replace(/\s+/g, " ").trim(), 200);
  const domain = input.sourceDomain?.replace(/^www\./, "").trim() || "";

  const res = new ImageResponse(
    (
      <div
        style={{
          width: "1200px",
          height: "628px",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "64px 72px",
          background: "linear-gradient(135deg, #0f172a 0%, #1e293b 60%, #0f172a 100%)",
          color: "#f8fafc",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              padding: "8px 18px",
              borderRadius: "999px",
              background: "rgba(56, 189, 248, 0.16)",
              border: "1px solid rgba(56, 189, 248, 0.4)",
              color: "#7dd3fc",
              fontSize: "20px",
              fontWeight: 700,
              letterSpacing: "0.08em",
            }}
          >
            {pillar}
          </div>
          {domain ? (
            <div style={{ display: "flex", color: "#94a3b8", fontSize: "20px", fontWeight: 500 }}>
              {domain}
            </div>
          ) : null}
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "24px", marginTop: "16px", marginBottom: "16px" }}>
          <div
            style={{
              display: "flex",
              fontSize: title.length > 75 ? "44px" : "52px",
              fontWeight: 800,
              lineHeight: 1.18,
              color: "#ffffff",
              letterSpacing: "-0.02em",
            }}
          >
            {title}
          </div>
          {takeaway ? (
            <div
              style={{
                display: "flex",
                fontSize: "26px",
                lineHeight: 1.45,
                color: "#cbd5e1",
                borderLeft: "4px solid #38bdf8",
                paddingLeft: "22px",
              }}
            >
              {takeaway}
            </div>
          ) : null}
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            borderTop: "1px solid rgba(148, 163, 184, 0.22)",
            paddingTop: "22px",
            color: "#94a3b8",
            fontSize: "19px",
          }}
        >
          <div style={{ display: "flex", fontWeight: 600, color: "#e2e8f0" }}>Research Breakdown &amp; Engineering Notes</div>
          <div style={{ display: "flex" }}>Verified Primary Source</div>
        </div>
      </div>
    ),
    { width: 1200, height: 628 },
  );

  return res.arrayBuffer();
}
