import "server-only";
import { env } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/server";
import { POST_FORMATS } from "@/lib/types";

export interface ShowcasePost {
  slug: string;
  title: string;
  content: string;
  publishedDate: string;
  pillar: string;
  format: string;
  postUrl: string | null;
  imageUrl: string | null;
  carouselPdfUrl: string | null;
  mediaKind: "Carousel PDF" | "Editorial Image" | "Infographic Card";
  wordCount: number;
}

export interface ShowcasePillar {
  name: string;
  description: string;
}

export interface PublicShowcaseData {
  stats: {
    publishedPosts: number;
    topicsAnalyzed: number;
    dossiersBuilt: number;
    activeSources: number;
  };
  pillars: ShowcasePillar[];
  posts: ShowcasePost[];
}

const FORMAT_LABELS = new Map<string, string>(POST_FORMATS.map((f) => [f.value, f.label]));

function safeHttpsUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!/^https:\/\/[^\s]+$/i.test(trimmed)) return null;
  return trimmed;
}

function safeLinkedInPostUrl(raw: unknown): string | null {
  const url = safeHttpsUrl(raw);
  if (!url) return null;
  return /^https:\/\/(www\.)?linkedin\.com\//i.test(url) ? url : null;
}

function deriveTitle(draftTitle: string | null | undefined, content: string): string {
  const t = draftTitle?.trim();
  if (t && t.length >= 4) return t;
  const firstLine = content
    .split("\n")
    .map((l) => l.trim())
    .find(Boolean);
  if (!firstLine) return "Published Technical Post";
  return firstLine.length > 96 ? `${firstLine.slice(0, 93).trimEnd()}…` : firstLine;
}

export interface RawShowcasePostInput {
  content: string;
  published_at: string;
  format: string | null;
  post_url: string | null;
  pillar_name: string | null;
  draft_title?: string | null;
  image_url?: string | null;
  carousel_pdf_url?: string | null;
  image_origin?: string | null;
}

/**
 * Pure sanitizer: converts raw DB rows into strictly public ShowcasePost objects
 * with zero internal UUIDs, user IDs, emails, metrics, or non-HTTPS URLs.
 */
export function sanitizeShowcasePosts(rows: RawShowcasePostInput[]): ShowcasePost[] {
  return rows.map((row, idx) => {
    const content = (row.content ?? "").trim();
    const carouselPdfUrl = safeHttpsUrl(row.carousel_pdf_url);
    const imageUrl = safeHttpsUrl(row.image_url);
    const mediaKind: ShowcasePost["mediaKind"] = carouselPdfUrl
      ? "Carousel PDF"
      : imageUrl && row.image_origin !== "fallback_poster"
        ? "Editorial Image"
        : "Infographic Card";
    const wordCount = content ? content.split(/\s+/).filter(Boolean).length : 0;

    return {
      slug: `post-${idx + 1}`,
      title: deriveTitle(row.draft_title, content),
      content,
      publishedDate: row.published_at.slice(0, 10),
      pillar: row.pillar_name?.trim() || "Engineering",
      format: (row.format && FORMAT_LABELS.get(row.format)) || "Technical Insight",
      postUrl: safeLinkedInPostUrl(row.post_url),
      imageUrl,
      carouselPdfUrl,
      mediaKind,
      wordCount,
    };
  });
}

/**
 * Loads strictly non-confidential, public-safe showcase data for `/showcase`.
 * Never queries tokens, emails, user preferences, unpublished/rejected drafts,
 * private analytics, personal_context, or error logs.
 */
export async function loadPublicShowcaseData(): Promise<PublicShowcaseData> {
  const userId = env.ownerUserId();
  const admin = createAdminClient();

  const [
    { data: posts, count: publishedCount },
    { count: topicsCount },
    { count: dossiersCount },
    { count: sourcesCount },
    { data: pillars },
  ] = await Promise.all([
    admin
      .from("published_posts")
      .select("draft_id, pillar_id, format, content, post_url, published_at", { count: "exact" })
      .eq("user_id", userId)
      .order("published_at", { ascending: false })
      .limit(24),
    admin.from("topics").select("id", { count: "exact", head: true }).eq("user_id", userId),
    admin.from("research_dossiers").select("id", { count: "exact", head: true }).eq("user_id", userId),
    admin.from("sources").select("id", { count: "exact", head: true }).eq("user_id", userId).eq("active", true),
    admin
      .from("content_pillars")
      .select("id, name, description")
      .eq("user_id", userId)
      .eq("active", true)
      .order("sort_order", { ascending: true }),
  ]);

  const pillarById = new Map<string, string>();
  const publicPillars: ShowcasePillar[] = [];
  for (const p of pillars ?? []) {
    const name = String(p.name ?? "").trim();
    if (!name) continue;
    pillarById.set(String(p.id), name);
    publicPillars.push({ name, description: String(p.description ?? "").trim() });
  }

  // Only fetch title + public media metadata for drafts that were actually published.
  const draftIds = (posts ?? [])
    .map((p) => p.draft_id as string | null)
    .filter((id): id is string => typeof id === "string" && id.length > 0);

  const draftMetaById = new Map<string, { title: string | null; image_url: string | null; carousel_pdf_url: string | null; image_origin: string | null }>();
  if (draftIds.length > 0) {
    const { data: publishedDrafts } = await admin
      .from("drafts")
      .select("id, title, image_url, generation_meta")
      .eq("user_id", userId)
      .eq("status", "published")
      .in("id", draftIds);

    for (const d of publishedDrafts ?? []) {
      const gm = (d.generation_meta as Record<string, unknown> | null) ?? null;
      const carousel = (gm?.carousel as { pdf_url?: unknown } | undefined) ?? undefined;
      draftMetaById.set(String(d.id), {
        title: typeof d.title === "string" ? d.title : null,
        image_url: typeof d.image_url === "string" ? d.image_url : null,
        carousel_pdf_url: typeof carousel?.pdf_url === "string" ? carousel.pdf_url : null,
        image_origin: typeof gm?.image_origin === "string" ? gm.image_origin : null,
      });
    }
  }

  const rawRows: RawShowcasePostInput[] = (posts ?? []).map((p) => {
    const dm = p.draft_id ? draftMetaById.get(String(p.draft_id)) : undefined;
    return {
      content: String(p.content ?? ""),
      published_at: String(p.published_at ?? ""),
      format: typeof p.format === "string" ? p.format : null,
      post_url: typeof p.post_url === "string" ? p.post_url : null,
      pillar_name: p.pillar_id ? pillarById.get(String(p.pillar_id)) ?? null : null,
      draft_title: dm?.title ?? null,
      image_url: dm?.image_url ?? null,
      carousel_pdf_url: dm?.carousel_pdf_url ?? null,
      image_origin: dm?.image_origin ?? null,
    };
  });

  return {
    stats: {
      publishedPosts: publishedCount ?? rawRows.length,
      topicsAnalyzed: topicsCount ?? 0,
      dossiersBuilt: dossiersCount ?? 0,
      activeSources: sourcesCount ?? 0,
    },
    pillars: publicPillars,
    posts: sanitizeShowcasePosts(rawRows),
  };
}
