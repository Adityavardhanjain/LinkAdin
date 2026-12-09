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

interface Palette {
  bg: string;
  surface: string;
  border: string;
  ink: string;
  muted: string;
  accent: string;
  accentBg: string;
  accentBorder: string;
  footerBg: string;
  footerInk: string;
}

const PALETTES: Record<string, Palette> = {
  ai: {
    bg: "#F7F6F2",
    surface: "#FFFFFF",
    border: "#E2E0D8",
    ink: "#111315",
    muted: "#4B5563",
    accent: "#1D4ED8",
    accentBg: "#EFF6FF",
    accentBorder: "#BFDBFE",
    footerBg: "#111827",
    footerInk: "#F9FAFB",
  },
  systems: {
    bg: "#F4F6F4",
    surface: "#FFFFFF",
    border: "#DCE2DC",
    ink: "#0F172A",
    muted: "#475569",
    accent: "#047857",
    accentBg: "#ECFDF5",
    accentBorder: "#A7F3D0",
    footerBg: "#064E3B",
    footerInk: "#ECFDF5",
  },
  engineering: {
    bg: "#FAF8F5",
    surface: "#FFFFFF",
    border: "#E5E0D8",
    ink: "#18181B",
    muted: "#52525B",
    accent: "#B45309",
    accentBg: "#FFFBEB",
    accentBorder: "#FDE68A",
    footerBg: "#18181B",
    footerInk: "#FAFAFA",
  },
  space: {
    bg: "#0B1020",
    surface: "#131B31",
    border: "#24304E",
    ink: "#F8FAFC",
    muted: "#CBD5E1",
    accent: "#38BDF8",
    accentBg: "rgba(56, 189, 248, 0.14)",
    accentBorder: "rgba(56, 189, 248, 0.38)",
    footerBg: "#1E293B",
    footerInk: "#F8FAFC",
  },
};

function pickPalette(pillar?: string | null): Palette {
  const p = (pillar ?? "").toLowerCase();
  if (p.includes("space")) return PALETTES.space;
  if (p.includes("computer") || p.includes("data")) return PALETTES.systems;
  if (p.includes("engineer") || p.includes("build")) return PALETTES.engineering;
  return PALETTES.ai;
}

function buildFallbackSpec(input: EditorialCardInput): VisualCardSpec {
  const lines = input.takeaway
    .split(/\n+/)
    .map((l) => l.trim())
    .filter((l) => l.length > 20 && !/^Sources?:/i.test(l));
  return {
    layout: "cheat_sheet",
    eyebrow: (input.pillar?.trim() || "ENGINEERING BREAKDOWN").toUpperCase(),
    headline: truncate(input.title.trim(), 72),
    subheadline: truncate(lines[0] || "Key technical architecture & real-world trade-offs", 115),
    hero_stat: null,
    old_way: null,
    new_way: null,
    items: lines.slice(1, 4).map((l, idx) => ({
      badge: `0${idx + 1}`,
      title: truncate(l.replace(/^(\d+[.)]|[-•→])\s*/, ""), 54),
      detail: truncate(l.replace(/^(\d+[.)]|[-•→])\s*/, ""), 115),
    })),
    footer_takeaway: input.sourceName
      ? `Source: ${truncate(input.sourceName, 60)}`
      : input.sourceDomain
        ? `Source: ${input.sourceDomain.replace(/^www\./, "")}`
        : "Verified Technical Breakdown",
  };
}

/**
 * Renders a crisp 1080x1350 (4:5 portrait) mobile-first visual infographic PNG.
 * Designed for high LinkedIn mobile dwell time, readability without zooming,
 * Saves, and Reposts.
 */
export async function renderEditorialCardPng(input: EditorialCardInput): Promise<ArrayBuffer> {
  const spec = input.spec ?? buildFallbackSpec(input);
  const pal = pickPalette(input.pillar || spec.eyebrow);
  const isDark = pal === PALETTES.space;

  const eyebrow = truncate((spec.eyebrow || input.pillar || "TECH BREAKDOWN").toUpperCase(), 36);
  const headline = truncate(spec.headline || input.title, 76);
  const subheadline = truncate(spec.subheadline || "", 125);
  const items = (spec.items ?? []).slice(0, 3);
  const sourceLabel = truncate(
    input.sourceName || input.sourceDomain?.replace(/^www\./, "") || "Verified Engineering Brief",
    42,
  );
  const footerText = truncate(spec.footer_takeaway || "Save this breakdown for your next architecture review", 92);

  const useComparison =
    spec.layout === "comparison" &&
    spec.old_way &&
    spec.new_way &&
    spec.old_way.points?.length > 0 &&
    spec.new_way.points?.length > 0;

  const res = new ImageResponse(
    (
      <div
        style={{
          width: "1080px",
          height: "1350px",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "60px 64px",
          background: pal.bg,
          color: pal.ink,
          fontFamily: "sans-serif",
        }}
      >
        {/* Top bar */}
        <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                padding: "10px 20px",
                borderRadius: "999px",
                background: pal.accentBg,
                border: `2px solid ${pal.accentBorder}`,
                color: pal.accent,
                fontSize: "20px",
                fontWeight: 800,
                letterSpacing: "0.08em",
              }}
            >
              {eyebrow}
            </div>
            <div
              style={{
                display: "flex",
                fontSize: "20px",
                fontWeight: 600,
                color: pal.muted,
              }}
            >
              {sourceLabel}
            </div>
          </div>

          <div
            style={{
              display: "flex",
              fontSize: headline.length > 56 ? "48px" : "54px",
              fontWeight: 800,
              lineHeight: 1.14,
              letterSpacing: "-0.025em",
              color: pal.ink,
            }}
          >
            {headline}
          </div>

          {subheadline ? (
            <div
              style={{
                display: "flex",
                fontSize: "26px",
                lineHeight: 1.38,
                color: pal.muted,
                fontWeight: 500,
              }}
            >
              {subheadline}
            </div>
          ) : null}
        </div>

        {/* Middle visual payload */}
        <div style={{ display: "flex", flexDirection: "column", gap: "22px", marginTop: "18px", marginBottom: "18px", flexGrow: 1, justifyContent: "center" }}>
          {spec.hero_stat && spec.hero_stat.value ? (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "28px",
                padding: "28px 34px",
                borderRadius: "24px",
                background: pal.accentBg,
                border: `2px solid ${pal.accentBorder}`,
              }}
            >
              <div
                style={{
                  display: "flex",
                  fontSize: "68px",
                  fontWeight: 900,
                  color: pal.accent,
                  letterSpacing: "-0.03em",
                  lineHeight: 1,
                }}
              >
                {truncate(spec.hero_stat.value, 12)}
              </div>
              <div
                style={{
                  display: "flex",
                  fontSize: "26px",
                  fontWeight: 700,
                  color: pal.ink,
                  lineHeight: 1.3,
                  flex: 1,
                }}
              >
                {truncate(spec.hero_stat.label, 90)}
              </div>
            </div>
          ) : null}

          {useComparison ? (
            <div style={{ display: "flex", flexDirection: "column", gap: "22px" }}>
              {/* Old Way */}
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "14px",
                  padding: "30px 34px",
                  borderRadius: "24px",
                  background: isDark ? "rgba(239, 68, 68, 0.12)" : "#FEF2F2",
                  border: isDark ? "2px solid rgba(248, 113, 113, 0.35)" : "2px solid #FECACA",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                  <div
                    style={{
                      display: "flex",
                      padding: "6px 14px",
                      borderRadius: "8px",
                      background: "#DC2626",
                      color: "#FFFFFF",
                      fontSize: "18px",
                      fontWeight: 800,
                      letterSpacing: "0.06em",
                    }}
                  >
                    THE OLD BOTTLENECK
                  </div>
                  <div style={{ display: "flex", fontSize: "27px", fontWeight: 800, color: isDark ? "#FCA5A5" : "#991B1B" }}>
                    {truncate(spec.old_way!.title, 44)}
                  </div>
                </div>
                {spec.old_way!.points.slice(0, 3).map((pt, idx) => (
                  <div key={idx} style={{ display: "flex", alignItems: "center", gap: "14px", fontSize: "24px", lineHeight: 1.35, color: pal.ink, fontWeight: 500 }}>
                    <div style={{ display: "flex", width: "12px", height: "12px", borderRadius: "999px", background: "#DC2626", flexShrink: 0 }} />
                    <span>{truncate(pt, 88)}</span>
                  </div>
                ))}
              </div>

              {/* New Way */}
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "14px",
                  padding: "30px 34px",
                  borderRadius: "24px",
                  background: isDark ? "rgba(16, 185, 129, 0.14)" : "#ECFDF5",
                  border: isDark ? "2px solid rgba(52, 211, 153, 0.4)" : "2px solid #A7F3D0",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                  <div
                    style={{
                      display: "flex",
                      padding: "6px 14px",
                      borderRadius: "8px",
                      background: "#059669",
                      color: "#FFFFFF",
                      fontSize: "18px",
                      fontWeight: 800,
                      letterSpacing: "0.06em",
                    }}
                  >
                    THE NEW SHIFT
                  </div>
                  <div style={{ display: "flex", fontSize: "27px", fontWeight: 800, color: isDark ? "#6EE7B7" : "#065F46" }}>
                    {truncate(spec.new_way!.title, 44)}
                  </div>
                </div>
                {spec.new_way!.points.slice(0, 3).map((pt, idx) => (
                  <div key={idx} style={{ display: "flex", alignItems: "center", gap: "14px", fontSize: "24px", lineHeight: 1.35, color: pal.ink, fontWeight: 600 }}>
                    <div style={{ display: "flex", width: "12px", height: "12px", borderRadius: "999px", background: "#059669", flexShrink: 0 }} />
                    <span>{truncate(pt, 88)}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
              {items.map((item, idx) => (
                <div
                  key={idx}
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    gap: "22px",
                    padding: "26px 30px",
                    borderRadius: "22px",
                    background: pal.surface,
                    border: `2px solid ${pal.border}`,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      minWidth: "64px",
                      height: "64px",
                      padding: "0 14px",
                      borderRadius: "16px",
                      background: pal.accentBg,
                      border: `2px solid ${pal.accentBorder}`,
                      color: pal.accent,
                      fontSize: "26px",
                      fontWeight: 900,
                    }}
                  >
                    {truncate(item.badge || `0${idx + 1}`, 8)}
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: "6px", flex: 1 }}>
                    <div style={{ display: "flex", fontSize: "27px", fontWeight: 800, color: pal.ink, lineHeight: 1.25 }}>
                      {truncate(item.title, 58)}
                    </div>
                    <div style={{ display: "flex", fontSize: "23px", fontWeight: 500, color: pal.muted, lineHeight: 1.36 }}>
                      {truncate(item.detail, 118)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Bottom key takeaway bar */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "24px 32px",
            borderRadius: "20px",
            background: pal.footerBg,
            color: pal.footerInk,
          }}
        >
          <div style={{ display: "flex", fontSize: "23px", fontWeight: 700, lineHeight: 1.3 }}>
            {footerText}
          </div>
        </div>
      </div>
    ),
    { width: 1080, height: 1350 },
  );

  return res.arrayBuffer();
}
