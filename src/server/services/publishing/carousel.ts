import { ImageResponse } from "next/og";
import { PDFDocument } from "pdf-lib";
import { z } from "zod";
import type { Draft, ResearchDossier } from "@/lib/types";
import type { LlmClient } from "@/server/llm/types";
import { sanitizePostBody } from "@/server/services/writing/prompts";
import { buildSlideElement, type CarouselSlide, type CarouselSpec } from "./carousel-slides";

export type { CarouselCompareSide, CarouselSlide, CarouselSpec } from "./carousel-slides";

const compareSideSchema = z.object({
  title: z.string().max(80),
  points: z.array(z.string().max(120)).min(1).max(3),
});

export const carouselSpecSchema = z.object({
  title: z.string().min(4).max(100),
  slides: z
    .array(
      z.object({
        kind: z.enum(["cover", "point", "stat", "compare", "closing"]),
        headline: z.string().min(3).max(80),
        body: z.string().max(240).default(""),
        stat: z.object({ value: z.string().max(30), label: z.string().max(100) }).nullable().optional(),
        left: compareSideSchema.nullable().optional(),
        right: compareSideSchema.nullable().optional(),
      }),
    )
    .min(5)
    .max(8),
});

function extractDigitTokens(text: string): string[] {
  const matches = text.match(/\S*\d\S*/g) ?? [];
  return matches
    .map((t) => t.replace(/^[('"«[#]+|[)'"».,:;!?%\]/]+$/g, "").toLowerCase())
    .filter((t) => /\d/.test(t));
}

function slideTextForNumberCheck(s: CarouselSlide): string {
  const parts = [s.headline, s.body];
  if (s.stat) parts.push(s.stat.value, s.stat.label);
  if (s.left) parts.push(s.left.title, ...s.left.points);
  if (s.right) parts.push(s.right.title, ...s.right.points);
  return parts.join(" ");
}

/**
 * Deterministic anti-hallucination guard for carousels:
 * Every token containing a digit inside slide copy must appear in either the
 * approved draft content or the verified dossier findings/quotes. Any slide with
 * an unsupported numeric token is dropped; if fewer than 5 slides remain,
 * returns `null` so Wednesday publishing safely falls back to the post image.
 */
export function filterVerifiedCarouselSlides(
  spec: CarouselSpec,
  draftContent: string,
  dossier: Pick<ResearchDossier, "key_findings" | "sources">,
): CarouselSpec | null {
  const corpus = [
    draftContent,
    ...dossier.key_findings.filter((f) => f.quote_verified).flatMap((f) => [f.finding, f.quote]),
    ...dossier.sources.filter((s) => s.fetched && s.kind !== "discussion").map((s) => s.excerpt.slice(0, 6000)),
  ]
    .join(" ")
    .toLowerCase();

  const cleanText = (s: string) => sanitizePostBody(s).slice(0, 200);

  const kept: CarouselSlide[] = [];
  for (const slide of spec.slides) {
    const tokens = extractDigitTokens(slideTextForNumberCheck(slide));
    const unsupported = tokens.some((tok) => !corpus.includes(tok));
    if (unsupported) continue;
    kept.push({
      kind: slide.kind,
      headline: cleanText(slide.headline).slice(0, 60),
      body: cleanText(slide.body).slice(0, 170),
      stat: slide.stat ? { value: cleanText(slide.stat.value).slice(0, 24), label: cleanText(slide.stat.label).slice(0, 90) } : null,
      left: slide.left
        ? { title: cleanText(slide.left.title).slice(0, 40), points: slide.left.points.slice(0, 3).map((p) => cleanText(p).slice(0, 95)) }
        : null,
      right: slide.right
        ? { title: cleanText(slide.right.title).slice(0, 40), points: slide.right.points.slice(0, 3).map((p) => cleanText(p).slice(0, 95)) }
        : null,
    });
  }

  if (kept.length < 5) return null;
  return { title: cleanText(spec.title).slice(0, 80), slides: kept };
}

const CAROUSEL_SYSTEM = `You turn a verified LinkedIn post and its research dossier into a crisp 6 to 8 slide swipeable PDF carousel.

RULES
1. Return 6 to 8 slides total:
   - Slide 1: kind "cover" — a bold, scroll-stopping hook headline (<= 60 chars) + 1-line deck (<= 120 chars).
   - Slides 2..N-1: mix "point", "stat" (when a [VERIFIED] metric exists), and "compare" (when contrasting before vs after). One clear idea per slide (headline <= 60 chars, body <= 170 chars).
   - Last slide: kind "closing" — sharp final takeaway and a subtle bookmark nudge like "Save this for later." (zero "comment KEYWORD" or engagement bait).
2. Plain spoken English. Zero em dashes or en dashes.
3. FACTUAL DISCIPLINE: Every number, metric, percentage, or named result MUST come from the post or [VERIFIED] findings in the dossier. Never invent statistics.

OUTPUT — return ONLY valid JSON:
{
  "title": "Short document title (<= 80 chars)",
  "slides": [
    {
      "kind": "cover | point | stat | compare | closing",
      "headline": "Sharp <= 60 char slide headline",
      "body": "Concise <= 170 char explanation",
      "stat": {"value": "18x", "label": "short metric label"} | null,
      "left": {"title": "Before", "points": ["short point"]} | null,
      "right": {"title": "Now", "points": ["short point"]} | null
    }
  ]
}`;

export async function buildCarouselSpec(
  llm: LlmClient,
  input: {
    draft: Pick<Draft, "title" | "content">;
    dossier: Pick<ResearchDossier, "key_findings" | "sources" | "limitations" | "implications">;
  },
): Promise<CarouselSpec | null> {
  const verifiedFindings = input.dossier.key_findings
    .filter((f) => f.quote_verified)
    .map((f) => `- (${f.source_id}) ${f.finding}\n  quote: "${f.quote}"`)
    .join("\n");

  const user = `POST TITLE: ${input.draft.title}

POST BODY
${input.draft.content}

[VERIFIED] DOSSIER FINDINGS
${verifiedFindings || "(none)"}`;

  const { data } = await llm.completeJson(
    {
      system: CAROUSEL_SYSTEM,
      messages: [{ role: "user", content: user }],
      temperature: 0.35,
      maxTokens: 2400,
      purpose: "default",
    },
    carouselSpecSchema,
  );

  return filterVerifiedCarouselSlides(data, input.draft.content, input.dossier);
}

async function fetchCoverAsDataUrl(coverImageUrl?: string | null): Promise<string | null> {
  if (!coverImageUrl || !/^https?:\/\//i.test(coverImageUrl)) return null;
  try {
    const res = await fetch(coverImageUrl, {
      headers: { accept: "image/jpeg,image/png" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const ct = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    const mime = ct === "image/jpg" ? "image/jpeg" : ct;
    if (mime !== "image/jpeg" && mime !== "image/png") return null;
    const bytes = await res.arrayBuffer();
    if (bytes.byteLength < 5000 || bytes.byteLength > 8 * 1024 * 1024) return null;
    return `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;
  } catch {
    return null;
  }
}

export async function renderCarouselSlidePng(opts: {
  slide: CarouselSlide;
  index: number;
  total: number;
  title: string;
  coverDataUrl?: string | null;
  authorLabel?: string | null;
}): Promise<ArrayBuffer> {
  const el = buildSlideElement(opts);
  const res = new ImageResponse(el, { width: 1080, height: 1350 });
  return res.arrayBuffer();
}

export async function renderCarouselPdf(
  spec: CarouselSpec,
  opts: { coverImageUrl?: string | null; authorLabel?: string | null } = {},
): Promise<{ pdfBytes: Uint8Array; slidePngs: ArrayBuffer[] }> {
  const coverDataUrl = await fetchCoverAsDataUrl(opts.coverImageUrl);
  const total = spec.slides.length;
  const slidePngs: ArrayBuffer[] = [];

  for (let i = 0; i < total; i++) {
    const png = await renderCarouselSlidePng({
      slide: spec.slides[i],
      index: i,
      total,
      title: spec.title,
      coverDataUrl: i === 0 ? coverDataUrl : null,
      authorLabel: opts.authorLabel,
    });
    slidePngs.push(png);
  }

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(spec.title);
  for (const pngBuf of slidePngs) {
    const img = await pdfDoc.embedPng(pngBuf);
    const page = pdfDoc.addPage([540, 675]);
    page.drawImage(img, { x: 0, y: 0, width: 540, height: 675 });
  }
  const pdfBytes = await pdfDoc.save();
  return { pdfBytes, slidePngs };
}
