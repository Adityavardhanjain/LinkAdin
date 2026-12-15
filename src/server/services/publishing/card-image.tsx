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
  bgGradient: string;
  ink: string;
  muted: string;
  rule: string;
  accent: string;
  accentSoft: string;
  accentBorder: string;
  surface: string;
  surfaceBorder: string;
  oldAccent: string;
  oldSurface: string;
  oldBorder: string;
}

const THEMES: Record<string, PosterTheme> = {
  ai: {
    bgGradient: "linear-gradient(155deg, #070B14 0%, #0F172A 55%, #0B1324 100%)",
    ink: "#F8FAFC",
    muted: "#94A3B8",
    rule: "#1E293B",
    accent: "#38BDF8",
    accentSoft: "rgba(56, 189, 248, 0.12)",
    accentBorder: "rgba(56, 189, 248, 0.38)",
    surface: "rgba(15, 23, 42, 0.85)",
    surfaceBorder: "#1E293B",
    oldAccent: "#F87171",
    oldSurface: "rgba(127, 29, 29, 0.18)",
    oldBorder: "rgba(248, 113, 113, 0.35)",
  },
  paper: {
    bgGradient: "linear-gradient(160deg, #FAF8F3 0%, #F1EDE4 100%)",
    ink: "#0F172A",
    muted: "#475569",
    rule: "#CBD5E1",
    accent: "#1D4ED8",
    accentSoft: "rgba(29, 78, 216, 0.08)",
    accentBorder: "rgba(29, 78, 216, 0.32)",
    surface: "#FFFFFF",
    surfaceBorder: "#CBD5E1",
    oldAccent: "#B91C1C",
    oldSurface: "#FEF2F2",
    oldBorder: "#FECACA",
  },
  forest: {
    bgGradient: "linear-gradient(155deg, #06120E 0%, #0B2018 55%, #071712 100%)",
    ink: "#ECFDF5",
    muted: "#A7F3D0",
    rule: "#1B3B2E",
    accent: "#34D399",
    accentSoft: "rgba(52, 211, 153, 0.12)",
    accentBorder: "rgba(52, 211, 153, 0.38)",
    surface: "rgba(9, 28, 21, 0.88)",
    surfaceBorder: "#1B3B2E",
    oldAccent: "#FB923C",
    oldSurface: "rgba(124, 45, 18, 0.22)",
    oldBorder: "rgba(251, 146, 60, 0.38)",
  },
};

function pickTheme(pillar?: string | null): PosterTheme {
  const p = (pillar ?? "").toLowerCase();
  if (p.includes("computer") || p.includes("data")) return THEMES.forest;
  if (p.includes("engineer") || p.includes("build")) return THEMES.paper;
  return THEMES.ai;
}

/**
 * High-contrast 1080x1350 (4:5 portrait) editorial infographic card used when a
 * source article lacks a validated primary photo, screenshot, or diagram.
 * Supports comparison (old_way vs new_way), hero_stat, and structured item flows.
 */
export async function renderEditorialCardPng(input: EditorialCardInput): Promise<ArrayBuffer> {
  const theme = pickTheme(input.pillar);
  const spec = input.spec;

  const eyebrow = truncate((spec?.eyebrow || input.pillar || "TECH BRIEF").toUpperCase(), 32);
  const headline = truncate((spec?.headline || input.title).trim(), 68);
  const paragraphs = input.takeaway
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p.length > 20 && !/^Sources?:/i.test(p));
  const deck = truncate(spec?.subheadline || paragraphs[0] || "", 135);
  const heroStat = spec?.hero_stat?.value ? spec.hero_stat : null;
  const oldWay = spec?.old_way?.points?.length ? spec.old_way : null;
  const newWay = spec?.new_way?.points?.length ? spec.new_way : null;
  const hasComparison = Boolean(oldWay && newWay);
  const items = (spec?.items ?? []).filter((it) => it.title.trim() || it.detail.trim()).slice(0, heroStat ? 3 : 4);
  const noteLine = truncate(
    spec?.footer_takeaway || (!items.length ? paragraphs[1] || "" : "") || "",
    125,
  );
  const provenance = truncate(
    (input.sourceName || input.sourceDomain?.replace(/^www\./, "") || "").trim(),
    40,
  );

  const headlineFontSize = headline.length > 54 ? "50px" : headline.length > 38 ? "56px" : "62px";

  const res = new ImageResponse(
    (
      <div
        style={{
          width: "1080px",
          height: "1350px",
          display: "flex",
          flexDirection: "column",
          background: theme.bgGradient,
          color: theme.ink,
          fontFamily: "sans-serif",
        }}
      >
        {/* Top accent stripe */}
        <div style={{ display: "flex", width: "1080px", height: "10px", background: theme.accent }} />

        <div
          style={{
            display: "flex",
            flex: 1,
            flexDirection: "column",
            justifyContent: "space-between",
            padding: "56px 68px 56px 68px",
          }}
        >
          {/* Header chrome */}
          <div style={{ display: "flex", flexDirection: "column", gap: "28px" }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                paddingBottom: "20px",
                borderBottom: `2px solid ${theme.rule}`,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "12px",
                  padding: "8px 18px",
                  borderRadius: "999px",
                  background: theme.accentSoft,
                  border: `1.5px solid ${theme.accentBorder}`,
                  fontSize: "19px",
                  fontWeight: 700,
                  letterSpacing: "0.1em",
                  color: theme.accent,
                }}
              >
                <span>{eyebrow}</span>
              </div>
              {provenance ? (
                <div style={{ display: "flex", fontSize: "20px", fontWeight: 600, color: theme.muted }}>
                  {provenance}
                </div>
              ) : null}
            </div>

            {/* Headline & Subheadline */}
            <div style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
              <div
                style={{
                  display: "flex",
                  fontSize: headlineFontSize,
                  fontWeight: 800,
                  lineHeight: 1.09,
                  letterSpacing: "-0.03em",
                  color: theme.ink,
                }}
              >
                {headline}
              </div>
              {deck ? (
                <div
                  style={{
                    display: "flex",
                    fontSize: "26px",
                    lineHeight: 1.38,
                    fontWeight: 400,
                    color: theme.muted,
                  }}
                >
                  {deck}
                </div>
              ) : null}
            </div>
          </div>

          {/* Center Infographic Body */}
          <div style={{ display: "flex", flexDirection: "column", gap: "22px", marginTop: "24px", marginBottom: "24px" }}>
            {heroStat ? (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "28px",
                  padding: hasComparison ? "20px 28px" : "28px 32px",
                  borderRadius: "20px",
                  background: theme.accentSoft,
                  border: `2px solid ${theme.accentBorder}`,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    fontSize: hasComparison ? "62px" : "80px",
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
                    fontSize: hasComparison ? "22px" : "25px",
                    lineHeight: 1.32,
                    fontWeight: 600,
                    color: theme.ink,
                    flex: 1,
                  }}
                >
                  {truncate(heroStat.label, 96)}
                </div>
              </div>
            ) : null}

            {hasComparison && oldWay && newWay ? (
              <div style={{ display: "flex", gap: "22px", width: "100%" }}>
                {/* Old Way Column */}
                <div
                  style={{
                    display: "flex",
                    flex: 1,
                    flexDirection: "column",
                    gap: "18px",
                    padding: "28px",
                    borderRadius: "20px",
                    background: theme.oldSurface,
                    border: `2px solid ${theme.oldBorder}`,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                    <div style={{ display: "flex", width: "12px", height: "12px", borderRadius: "6px", background: theme.oldAccent }} />
                    <div style={{ display: "flex", fontSize: "17px", fontWeight: 800, letterSpacing: "0.08em", color: theme.oldAccent }}>
                      BEFORE
                    </div>
                  </div>
                  <div style={{ display: "flex", fontSize: "27px", fontWeight: 700, lineHeight: 1.2, color: theme.ink }}>
                    {truncate(oldWay.title, 42)}
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
                    {oldWay.points.slice(0, 3).map((pt, idx) => (
                      <div key={idx} style={{ display: "flex", gap: "12px", alignItems: "flex-start" }}>
                        <div
                          style={{
                            display: "flex",
                            width: "8px",
                            height: "8px",
                            borderRadius: "4px",
                            background: theme.oldAccent,
                            marginTop: "11px",
                            flexShrink: 0,
                          }}
                        />
                        <div style={{ display: "flex", fontSize: "22px", lineHeight: 1.36, color: theme.ink, flex: 1 }}>
                          {truncate(pt, 95)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* New Way Column */}
                <div
                  style={{
                    display: "flex",
                    flex: 1,
                    flexDirection: "column",
                    gap: "18px",
                    padding: "28px",
                    borderRadius: "20px",
                    background: theme.accentSoft,
                    border: `2px solid ${theme.accentBorder}`,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                    <div style={{ display: "flex", width: "12px", height: "12px", borderRadius: "6px", background: theme.accent }} />
                    <div style={{ display: "flex", fontSize: "17px", fontWeight: 800, letterSpacing: "0.08em", color: theme.accent }}>
                      SHIFT
                    </div>
                  </div>
                  <div style={{ display: "flex", fontSize: "27px", fontWeight: 700, lineHeight: 1.2, color: theme.ink }}>
                    {truncate(newWay.title, 42)}
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
                    {newWay.points.slice(0, 3).map((pt, idx) => (
                      <div key={idx} style={{ display: "flex", gap: "12px", alignItems: "flex-start" }}>
                        <div
                          style={{
                            display: "flex",
                            width: "8px",
                            height: "8px",
                            borderRadius: "4px",
                            background: theme.accent,
                            marginTop: "11px",
                            flexShrink: 0,
                          }}
                        />
                        <div style={{ display: "flex", fontSize: "22px", lineHeight: 1.36, color: theme.ink, flex: 1 }}>
                          {truncate(pt, 95)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : items.length > 0 ? (
              <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
                {items.map((it, idx) => (
                  <div
                    key={idx}
                    style={{
                      display: "flex",
                      alignItems: "flex-start",
                      gap: "20px",
                      padding: "22px 26px",
                      borderRadius: "18px",
                      background: theme.surface,
                      border: `1.5px solid ${theme.surfaceBorder}`,
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        minWidth: "52px",
                        height: "44px",
                        padding: "0 12px",
                        borderRadius: "12px",
                        background: theme.accentSoft,
                        border: `1.5px solid ${theme.accentBorder}`,
                        fontSize: "20px",
                        fontWeight: 800,
                        color: theme.accent,
                      }}
                    >
                      {truncate(it.badge || `0${idx + 1}`, 8)}
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: "6px", flex: 1 }}>
                      {it.title ? (
                        <div style={{ display: "flex", fontSize: "25px", fontWeight: 700, lineHeight: 1.25, color: theme.ink }}>
                          {truncate(it.title, 54)}
                        </div>
                      ) : null}
                      {it.detail ? (
                        <div style={{ display: "flex", fontSize: "21px", lineHeight: 1.35, color: theme.muted }}>
                          {truncate(it.detail, 115)}
                        </div>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            ) : paragraphs[1] ? (
              <div
                style={{
                  display: "flex",
                  padding: "32px",
                  borderRadius: "20px",
                  background: theme.surface,
                  border: `1.5px solid ${theme.surfaceBorder}`,
                  fontSize: "26px",
                  lineHeight: 1.45,
                  color: theme.ink,
                }}
              >
                {truncate(paragraphs[1], 240)}
              </div>
            ) : null}
          </div>

          {/* Bottom Takeaway Bar */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "18px",
              padding: "22px 26px",
              borderRadius: "16px",
              background: theme.surface,
              border: `2px solid ${theme.rule}`,
            }}
          >
            <div
              style={{
                display: "flex",
                padding: "6px 14px",
                borderRadius: "8px",
                background: theme.accent,
                color: theme === THEMES.paper ? "#FFFFFF" : "#070B14",
                fontSize: "16px",
                fontWeight: 800,
                letterSpacing: "0.08em",
              }}
            >
              TAKEAWAY
            </div>
            <div style={{ display: "flex", fontSize: "22px", lineHeight: 1.35, fontWeight: 600, color: theme.ink, flex: 1 }}>
              {noteLine || truncate(headline, 95)}
            </div>
          </div>
        </div>
      </div>
    ),
    { width: 1080, height: 1350 },
  );

  return res.arrayBuffer();
}
