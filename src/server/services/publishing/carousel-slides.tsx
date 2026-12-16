import type { ReactElement } from "react";
import { truncate } from "@/lib/text";

export interface CarouselCompareSide {
  title: string;
  points: string[];
}

export interface CarouselSlide {
  kind: "cover" | "point" | "stat" | "compare" | "closing";
  headline: string;
  body: string;
  stat?: { value: string; label: string } | null;
  left?: CarouselCompareSide | null;
  right?: CarouselCompareSide | null;
}

export interface CarouselSpec {
  title: string;
  slides: CarouselSlide[];
}

interface SlidePalette {
  bg: string;
  bgGradient: string;
  ink: string;
  muted: string;
  cardBg: string;
  cardBorder: string;
  accent: string;
  accentInk: string;
  trackBg: string;
  numInk: string;
}

const PALETTES: SlidePalette[] = [
  // Cobalt
  {
    bg: "#1D4ED8",
    bgGradient: "linear-gradient(155deg, #1E40AF 0%, #1D4ED8 55%, #2563EB 100%)",
    ink: "#FFFFFF",
    muted: "rgba(255, 255, 255, 0.82)",
    cardBg: "rgba(15, 23, 42, 0.24)",
    cardBorder: "rgba(255, 255, 255, 0.26)",
    accent: "#FBBF24",
    accentInk: "#111827",
    trackBg: "rgba(255, 255, 255, 0.24)",
    numInk: "rgba(255, 255, 255, 0.28)",
  },
  // Coral
  {
    bg: "#F97362",
    bgGradient: "linear-gradient(155deg, #FB8575 0%, #F97362 58%, #EA5846 100%)",
    ink: "#111827",
    muted: "rgba(17, 24, 39, 0.78)",
    cardBg: "rgba(255, 255, 255, 0.42)",
    cardBorder: "rgba(17, 24, 39, 0.16)",
    accent: "#111827",
    accentInk: "#FFFFFF",
    trackBg: "rgba(17, 24, 39, 0.18)",
    numInk: "rgba(17, 24, 39, 0.20)",
  },
  // Amber
  {
    bg: "#FBBF24",
    bgGradient: "linear-gradient(155deg, #FCD34D 0%, #FBBF24 55%, #F59E0B 100%)",
    ink: "#111827",
    muted: "rgba(17, 24, 39, 0.78)",
    cardBg: "rgba(255, 255, 255, 0.48)",
    cardBorder: "rgba(17, 24, 39, 0.16)",
    accent: "#111827",
    accentInk: "#FFFFFF",
    trackBg: "rgba(17, 24, 39, 0.18)",
    numInk: "rgba(17, 24, 39, 0.20)",
  },
  // Emerald
  {
    bg: "#047857",
    bgGradient: "linear-gradient(155deg, #065F46 0%, #047857 55%, #059669 100%)",
    ink: "#FFFFFF",
    muted: "rgba(255, 255, 255, 0.84)",
    cardBg: "rgba(6, 78, 59, 0.36)",
    cardBorder: "rgba(255, 255, 255, 0.26)",
    accent: "#FBBF24",
    accentInk: "#111827",
    trackBg: "rgba(255, 255, 255, 0.24)",
    numInk: "rgba(255, 255, 255, 0.26)",
  },
  // Violet
  {
    bg: "#6D28D9",
    bgGradient: "linear-gradient(155deg, #5B21B6 0%, #6D28D9 55%, #7C3AED 100%)",
    ink: "#FFFFFF",
    muted: "rgba(255, 255, 255, 0.84)",
    cardBg: "rgba(17, 24, 39, 0.24)",
    cardBorder: "rgba(255, 255, 255, 0.26)",
    accent: "#34D399",
    accentInk: "#071310",
    trackBg: "rgba(255, 255, 255, 0.24)",
    numInk: "rgba(255, 255, 255, 0.28)",
  },
];

/**
 * Pure JSX slide builder for Satori (`next/og` `ImageResponse`, 1080x1350).
 * Every multi-child container sets `display: "flex"` and avoids Unicode dingbats/arrows.
 */
export function buildSlideElement(opts: {
  slide: CarouselSlide;
  index: number;
  total: number;
  title: string;
  coverDataUrl?: string | null;
  authorLabel?: string | null;
}): ReactElement {
  const { slide, index, total, coverDataUrl, authorLabel } = opts;
  const numLabel = String(index + 1).padStart(2, "0");
  const isCover = index === 0 || slide.kind === "cover";
  const footerText = truncate(authorLabel || opts.title || "Editorial Desk", 46);

  if (isCover) {
    const coverHeadline = truncate(slide.headline, 62);
    return (
      <div
        style={{
          width: "1080px",
          height: "1350px",
          display: "flex",
          flexDirection: "column",
          position: "relative",
          background: "linear-gradient(155deg, #090D1A 0%, #1E293B 55%, #0F172A 100%)",
          color: "#FFFFFF",
          fontFamily: "sans-serif",
          overflow: "hidden",
        }}
      >
        {coverDataUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={coverDataUrl}
            alt=""
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              width: "1080px",
              height: "1350px",
              objectFit: "cover",
            }}
          />
        ) : null}

        {/* Dark editorial gradient scrim for legibility over photos */}
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            width: "1080px",
            height: "1350px",
            display: "flex",
            background: coverDataUrl
              ? "linear-gradient(180deg, rgba(7,11,20,0.42) 0%, rgba(7,11,20,0.72) 48%, rgba(7,11,20,0.95) 88%)"
              : "linear-gradient(155deg, rgba(29,78,216,0.45) 0%, rgba(15,23,42,0.95) 75%)",
          }}
        />

        {/* Foreground content */}
        <div
          style={{
            position: "relative",
            display: "flex",
            flex: 1,
            flexDirection: "column",
            justifyContent: "space-between",
            padding: "76px 76px 72px 76px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "12px",
                padding: "10px 22px",
                borderRadius: "999px",
                background: "rgba(255, 255, 255, 0.14)",
                border: "2px solid rgba(255, 255, 255, 0.28)",
                fontSize: "20px",
                fontWeight: 700,
                letterSpacing: "0.1em",
                color: "#FFFFFF",
              }}
            >
              <span>{`01 / ${String(total).padStart(2, "0")}`}</span>
            </div>
            <div style={{ display: "flex", fontSize: "22px", fontWeight: 600, color: "rgba(255,255,255,0.85)" }}>
              {footerText}
            </div>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: "32px" }}>
            <div style={{ display: "flex", width: "92px", height: "8px", borderRadius: "4px", background: "#FBBF24" }} />
            <div
              style={{
                display: "flex",
                fontSize: coverHeadline.length > 44 ? "74px" : "82px",
                fontWeight: 900,
                lineHeight: 1.06,
                letterSpacing: "-0.035em",
                color: "#FFFFFF",
              }}
            >
              {coverHeadline}
            </div>
            {slide.body ? (
              <div
                style={{
                  display: "flex",
                  fontSize: "34px",
                  lineHeight: 1.38,
                  fontWeight: 400,
                  color: "rgba(241, 245, 249, 0.92)",
                  maxWidth: "880px",
                }}
              >
                {truncate(slide.body, 170)}
              </div>
            ) : null}
          </div>

          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "16px",
                padding: "14px 28px",
                borderRadius: "999px",
                background: "#FBBF24",
                color: "#111827",
                fontSize: "24px",
                fontWeight: 800,
                letterSpacing: "0.04em",
              }}
            >
              <span>Swipe</span>
              {/* CSS triangle right indicator (zero Unicode arrows) */}
              <div
                style={{
                  display: "flex",
                  width: 0,
                  height: 0,
                  borderTop: "9px solid transparent",
                  borderBottom: "9px solid transparent",
                  borderLeft: "14px solid #111827",
                }}
              />
            </div>

            <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
              {Array.from({ length: total }).map((_, seg) => (
                <div
                  key={seg}
                  style={{
                    display: "flex",
                    width: seg === 0 ? "38px" : "14px",
                    height: "10px",
                    borderRadius: "5px",
                    background: seg === 0 ? "#FBBF24" : "rgba(255,255,255,0.3)",
                  }}
                />
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  const p = PALETTES[(index - 1) % PALETTES.length];
  const headline = truncate(slide.headline, 62);
  const headlineSize = headline.length > 44 ? "58px" : "66px";
  const hasCompare =
    slide.kind === "compare" &&
    Boolean(slide.left?.points?.length) &&
    Boolean(slide.right?.points?.length);
  const isStat = slide.kind === "stat" && Boolean(slide.stat?.value);
  const isClosing = slide.kind === "closing" || index === total - 1;

  return (
    <div
      style={{
        width: "1080px",
        height: "1350px",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: "68px 72px 64px 72px",
        background: p.bgGradient,
        color: p.ink,
        fontFamily: "sans-serif",
      }}
    >
      {/* Top Row: Giant Slide Number + Deck Title */}
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between" }}>
        <div
          style={{
            display: "flex",
            fontSize: "104px",
            fontWeight: 900,
            lineHeight: 0.9,
            letterSpacing: "-0.04em",
            color: p.numInk,
          }}
        >
          {numLabel}
        </div>
        <div
          style={{
            display: "flex",
            padding: "10px 20px",
            borderRadius: "999px",
            background: p.cardBg,
            border: `2px solid ${p.cardBorder}`,
            fontSize: "19px",
            fontWeight: 700,
            letterSpacing: "0.06em",
            color: p.ink,
          }}
        >
          <span>{isClosing ? "TAKEAWAY" : truncate(opts.title.toUpperCase(), 32)}</span>
        </div>
      </div>

      {/* Main Content */}
      <div style={{ display: "flex", flexDirection: "column", gap: "34px", marginTop: "12px", marginBottom: "12px" }}>
        <div
          style={{
            display: "flex",
            fontSize: headlineSize,
            fontWeight: 900,
            lineHeight: 1.08,
            letterSpacing: "-0.03em",
            color: p.ink,
          }}
        >
          {headline}
        </div>

        {isStat && slide.stat ? (
          <div style={{ display: "flex", flexDirection: "column", gap: "26px" }}>
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "14px",
                padding: "40px 44px",
                borderRadius: "28px",
                background: p.cardBg,
                border: `2px solid ${p.cardBorder}`,
              }}
            >
              <div
                style={{
                  display: "flex",
                  fontSize: slide.stat.value.length > 6 ? "116px" : "156px",
                  fontWeight: 900,
                  lineHeight: 0.96,
                  letterSpacing: "-0.045em",
                  color: p.accent,
                }}
              >
                {truncate(slide.stat.value, 10)}
              </div>
              <div style={{ display: "flex", fontSize: "30px", fontWeight: 700, lineHeight: 1.3, color: p.ink }}>
                {truncate(slide.stat.label, 85)}
              </div>
            </div>
            {slide.body ? (
              <div style={{ display: "flex", fontSize: "34px", lineHeight: 1.42, fontWeight: 500, color: p.muted }}>
                {truncate(slide.body, 170)}
              </div>
            ) : null}
          </div>
        ) : hasCompare && slide.left && slide.right ? (
          <div style={{ display: "flex", flexDirection: "column", gap: "24px" }}>
            <div style={{ display: "flex", gap: "24px", width: "100%" }}>
              {[slide.left, slide.right].map((col, ci) => (
                <div
                  key={ci}
                  style={{
                    display: "flex",
                    flex: 1,
                    flexDirection: "column",
                    gap: "18px",
                    padding: "32px",
                    borderRadius: "24px",
                    background: p.cardBg,
                    border: `2px solid ${ci === 1 ? p.accent : p.cardBorder}`,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                    <div
                      style={{
                        display: "flex",
                        width: "14px",
                        height: "14px",
                        borderRadius: "7px",
                        background: ci === 1 ? p.accent : p.muted,
                      }}
                    />
                    <div style={{ display: "flex", fontSize: "28px", fontWeight: 800, lineHeight: 1.2, color: p.ink }}>
                      {truncate(col.title, 34)}
                    </div>
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
                    {col.points.slice(0, 3).map((pt, pi) => (
                      <div key={pi} style={{ display: "flex", gap: "14px", alignItems: "flex-start" }}>
                        <div
                          style={{
                            display: "flex",
                            width: "9px",
                            height: "9px",
                            borderRadius: "5px",
                            background: ci === 1 ? p.accent : p.ink,
                            marginTop: "14px",
                            flexShrink: 0,
                          }}
                        />
                        <div style={{ display: "flex", fontSize: "26px", lineHeight: 1.38, color: p.ink, flex: 1 }}>
                          {truncate(pt, 90)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            {slide.body ? (
              <div style={{ display: "flex", fontSize: "30px", lineHeight: 1.38, fontWeight: 500, color: p.muted }}>
                {truncate(slide.body, 145)}
              </div>
            ) : null}
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: "28px" }}>
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "24px",
                padding: "40px 44px",
                borderRadius: "28px",
                background: p.cardBg,
                border: `2px solid ${p.cardBorder}`,
              }}
            >
              <div style={{ display: "flex", width: "72px", height: "7px", borderRadius: "4px", background: p.accent }} />
              <div style={{ display: "flex", fontSize: "36px", lineHeight: 1.44, fontWeight: 500, color: p.ink }}>
                {truncate(slide.body, 175)}
              </div>
            </div>

            {isClosing ? (
              <div style={{ display: "flex" }}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "12px",
                    padding: "16px 30px",
                    borderRadius: "999px",
                    background: p.accent,
                    color: p.accentInk,
                    fontSize: "24px",
                    fontWeight: 800,
                    letterSpacing: "0.04em",
                  }}
                >
                  <span>Save this post for reference</span>
                </div>
              </div>
            ) : null}
          </div>
        )}
      </div>

      {/* Bottom Progress Bar + Footer */}
      <div style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
        <div style={{ display: "flex", gap: "10px", width: "100%" }}>
          {Array.from({ length: total }).map((_, seg) => (
            <div
              key={seg}
              style={{
                display: "flex",
                flex: 1,
                height: "8px",
                borderRadius: "4px",
                background: seg <= index ? p.accent : p.trackBg,
              }}
            />
          ))}
        </div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: "22px", fontWeight: 600, color: p.muted }}>
          <span>{footerText}</span>
          <span>{`${index + 1} / ${total}`}</span>
        </div>
      </div>
    </div>
  );
}
