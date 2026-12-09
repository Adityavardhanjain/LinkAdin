import { ImageResponse } from "next/og";
import { truncate } from "@/lib/text";

export interface VisualCardItem {
  badge: string;
  title: string;
  detail: string;
}

export interface VisualCardSpec {
  layout: "comparison" | "stats" | "flow" | "cheat_sheet";
  eyebrow: string;
  headline: string;
  subheadline: string;
  hero_stat?: { value: string; label: string } | null;
  old_way?: { title: string; points: string[] } | null;
  new_way?: { title: string; points: string[] } | null;
  items: VisualCardItem[];
  footer_takeaway: string;
}

export interface EditorialCardInput {
  pillar?: string | null;
  title: string;
  takeaway: string;
  sourceName?: string | null;
  sourceDomain?: string | null;
  spec?: VisualCardSpec | null;
}

interface PosterTheme {
  bg: string;
  ink: string;
  muted: string;
  rule: string;
  accent: string;
}

const THEMES: Record<string, PosterTheme> = {
  dark: {
    bg: "#0B0D12",
    ink: "#F5F5F4",
    muted: "#A1A1AA",
    rule: "#27272A",
    accent: "#60A5FA",
  },
  paper: {
    bg: "#F4F1EA",
    ink: "#141413",
    muted: "#57534E",
    rule: "#D6D1C7",
    accent: "#1D4ED8",
  },
  forest: {
    bg: "#0B1512",
    ink: "#F0FDF4",
    muted: "#A7F3D0",
    rule: "#1E3A2F",
    accent: "#34D399",
  },
};

function pickTheme(pillar?: string | null): PosterTheme {
  const p = (pillar ?? "").toLowerCase();
  if (p.includes("computer") || p.includes("data")) return THEMES.forest;
  if (p.includes("engineer") || p.includes("build")) return THEMES.paper;
  return THEMES.dark;
}

/**
 * Fallback 1080x1350 minimal editorial poster used ONLY when the primary source
 * page has no authentic photograph, product screenshot, or architecture diagram.
 * Styled as a clean typographic magazine cover rather than a multi-box AI widget.
 */
export async function renderEditorialCardPng(input: EditorialCardInput): Promise<ArrayBuffer> {
  const theme = pickTheme(input.pillar);
  const spec = input.spec;

  const eyebrow = truncate((spec?.eyebrow || input.pillar || "TECHNICAL NOTE").toUpperCase(), 34);
  const headline = truncate((spec?.headline || input.title).trim(), 72);
  const paragraphs = input.takeaway
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p.length > 25 && !/^Sources?:/i.test(p));
  const deck = truncate(spec?.subheadline || paragraphs[0] || "", 150);
  const heroStat = spec?.hero_stat?.value ? spec.hero_stat : null;
  const noteLine = truncate(
    spec?.footer_takeaway || spec?.items?.[0]?.detail || paragraphs[1] || "",
    140,
  );
  const provenance = truncate(
    (input.sourceName || input.sourceDomain?.replace(/^www\./, "") || "").trim(),
    44,
  );

  const res = new ImageResponse(
    (
      <div
        style={{
          width: "1080px",
          height: "1350px",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "88px 88px 80px 88px",
          background: theme.bg,
          color: theme.ink,
          fontFamily: "sans-serif",
        }}
      >
        {/* Top masthead hairline */}
        <div style={{ display: "flex", flexDirection: "column", gap: "24px" }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              paddingBottom: "22px",
              borderBottom: `2px solid ${theme.rule}`,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "14px",
                fontSize: "20px",
                fontWeight: 700,
                letterSpacing: "0.14em",
                color: theme.accent,
              }}
            >
              <div style={{ display: "flex", width: "10px", height: "10px", background: theme.accent }} />
              <span>{eyebrow}</span>
            </div>
            {provenance ? (
              <div style={{ display: "flex", fontSize: "20px", fontWeight: 500, color: theme.muted }}>
                {provenance}
              </div>
            ) : null}
          </div>
        </div>

        {/* Center editorial typography */}
        <div style={{ display: "flex", flexDirection: "column", gap: "40px", marginTop: "24px", marginBottom: "24px" }}>
          <div
            style={{
              display: "flex",
              fontSize: headline.length > 52 ? "66px" : "76px",
              fontWeight: 800,
              lineHeight: 1.08,
              letterSpacing: "-0.035em",
              color: theme.ink,
            }}
          >
            {headline}
          </div>

          {deck ? (
            <div
              style={{
                display: "flex",
                fontSize: "32px",
                lineHeight: 1.42,
                fontWeight: 400,
                color: theme.muted,
                maxWidth: "860px",
              }}
            >
              {deck}
            </div>
          ) : null}

          {heroStat ? (
            <div
              style={{
                display: "flex",
                alignItems: "baseline",
                gap: "32px",
                paddingTop: "36px",
                borderTop: `2px solid ${theme.rule}`,
              }}
            >
              <div
                style={{
                  display: "flex",
                  fontSize: "108px",
                  fontWeight: 900,
                  letterSpacing: "-0.04em",
                  lineHeight: 1,
                  color: theme.accent,
                }}
              >
                {truncate(heroStat.value, 10)}
              </div>
              <div
                style={{
                  display: "flex",
                  fontSize: "26px",
                  lineHeight: 1.35,
                  fontWeight: 500,
                  color: theme.ink,
                  flex: 1,
                }}
              >
                {truncate(heroStat.label, 96)}
              </div>
            </div>
          ) : null}
        </div>

        {/* Bottom editorial colophon */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "16px",
            paddingTop: "28px",
            borderTop: `2px solid ${theme.rule}`,
          }}
        >
          {noteLine ? (
            <div
              style={{
                display: "flex",
                fontSize: "25px",
                lineHeight: 1.4,
                fontWeight: 600,
                color: theme.ink,
              }}
            >
              {noteLine}
            </div>
          ) : null}
        </div>
      </div>
    ),
    { width: 1080, height: 1350 },
  );

  return res.arrayBuffer();
}
