import type { ExtractedImage } from "./extract";
import { validateCandidateImages, type ValidatedImage } from "./image-validator";

const QUERY_STOPWORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "best", "building", "by", "can", "for",
  "from", "how", "in", "introducing", "into", "is", "it", "its", "launching", "more",
  "new", "next", "of", "on", "or", "our", "scaling", "that", "the", "this", "to",
  "using", "via", "vs", "what", "why", "with", "you", "your",
]);

const SKIP_EDITORIAL_TITLE_RE =
  /\b(screenshot|diagram|chart|black and white|monochrome|scan|scanned|page \d|sheet music|document|corona|virus|covid|medical|disease|halloween|cute cat|circa 19\d\d)\b/i;

/**
 * Strips punctuation, model version numbers, and filler words down to 2–3 concrete
 * visual nouns so Openverse/Wikimedia AND-queries return vibrant editorial media.
 */
export function simplifyPhotoQuery(raw: string): string {
  const words = raw
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/\b[A-Za-z]+-\d+(?:\.\d+)*\b/g, " ")
    .replace(/\b\d+(?:\.\d+)+\b/g, " ")
    .replace(/[^A-Za-z0-9\s-]/g, " ")
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/^-+|-+$/g, ""))
    .filter((w) => w.length >= 2 && !/^\d+$/.test(w) && !QUERY_STOPWORDS.has(w));

  const unique: string[] = [];
  for (const w of words) {
    if (!unique.includes(w)) unique.push(w);
    if (unique.length >= 3) break;
  }
  return unique.join(" ");
}

function isCleanPhotoCandidate(width: number, height: number, url: string, title: string): boolean {
  if (!/^https?:\/\//i.test(url)) return false;
  if (!/\.(jpe?g|png)(\?|$)/i.test(url) && !/images\.(pexels|unsplash)\.com/i.test(url)) return false;
  if (width < 800 || height < 500) return false;
  const ratio = width / height;
  if (ratio < 0.75 || ratio > 2.0) return false;
  if (SKIP_EDITORIAL_TITLE_RE.test(title)) return false;
  return true;
}

async function searchPexels(
  query: string,
  apiKey: string,
  fetchImpl: typeof fetch,
): Promise<ExtractedImage[]> {
  try {
    const res = await fetchImpl(
      `https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=8&orientation=landscape`,
      { headers: { authorization: apiKey }, signal: AbortSignal.timeout(6000) },
    );
    if (!res.ok) return [];
    const data = (await res.json()) as {
      photos?: { src?: { large2x?: string; large?: string }; alt?: string; width?: number; height?: number }[];
    };
    const out: ExtractedImage[] = [];
    for (const p of data.photos ?? []) {
      const url = p.src?.large2x || p.src?.large;
      if (!url || !isCleanPhotoCandidate(p.width ?? 1200, p.height ?? 800, url, p.alt ?? "")) continue;
      out.push({ url, alt: p.alt || query, source: "figure" });
    }
    return out;
  } catch {
    return [];
  }
}

async function searchUnsplash(
  query: string,
  accessKey: string,
  fetchImpl: typeof fetch,
): Promise<ExtractedImage[]> {
  try {
    const res = await fetchImpl(
      `https://api.unsplash.com/search/photos?query=${encodeURIComponent(query)}&per_page=8&orientation=landscape`,
      { headers: { authorization: `Client-ID ${accessKey}` }, signal: AbortSignal.timeout(6000) },
    );
    if (!res.ok) return [];
    const data = (await res.json()) as {
      results?: { urls?: { regular?: string }; alt_description?: string | null; width?: number; height?: number }[];
    };
    const out: ExtractedImage[] = [];
    for (const p of data.results ?? []) {
      const rawUrl = p.urls?.regular;
      if (!rawUrl) continue;
      const url = rawUrl.includes("fm=") ? rawUrl : `${rawUrl}${rawUrl.includes("?") ? "&" : "?"}fm=jpg&q=85`;
      if (!isCleanPhotoCandidate(p.width ?? 1200, p.height ?? 800, url, p.alt_description ?? "")) continue;
      out.push({ url, alt: p.alt_description || query, source: "figure" });
    }
    return out;
  } catch {
    return [];
  }
}

async function searchOpenverse(
  query: string,
  userAgent: string,
  fetchImpl: typeof fetch,
): Promise<ExtractedImage[]> {
  try {
    const url = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}&page_size=12&mature=false&aspect_ratio=wide,square&category=photograph,illustration`;
    const res = await fetchImpl(url, {
      headers: { "user-agent": userAgent, accept: "application/json" },
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      results?: { title?: string | null; url?: string; width?: number; height?: number }[];
    };
    const out: ExtractedImage[] = [];
    for (const r of data.results ?? []) {
      if (!r.url || !r.width || !r.height) continue;
      if (!isCleanPhotoCandidate(r.width, r.height, r.url, r.title ?? "")) continue;
      out.push({ url: r.url, alt: (r.title ?? query).trim(), source: "figure" });
    }
    return out;
  } catch {
    return [];
  }
}

async function searchWikimediaCommons(
  query: string,
  userAgent: string,
  fetchImpl: typeof fetch,
): Promise<ExtractedImage[]> {
  try {
    const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrlimit=10&prop=imageinfo&iiprop=url|size|mime&format=json&gsrsearch=${encodeURIComponent(query)}`;
    const res = await fetchImpl(url, {
      headers: { "user-agent": userAgent, accept: "application/json" },
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      query?: {
        pages?: Record<
          string,
          {
            title?: string;
            imageinfo?: { url?: string; width?: number; height?: number; mime?: string }[];
          }
        >;
      };
    };
    const out: ExtractedImage[] = [];
    for (const page of Object.values(data.query?.pages ?? {})) {
      const info = page.imageinfo?.[0];
      if (!info?.url || !info.width || !info.height) continue;
      if (info.mime !== "image/jpeg" && info.mime !== "image/png") continue;
      const cleanTitle = (page.title ?? "").replace(/^File:/i, "").replace(/\.[^.]+$/, "");
      if (!isCleanPhotoCandidate(info.width, info.height, info.url, cleanTitle)) continue;
      out.push({ url: info.url, alt: cleanTitle || query, source: "figure" });
    }
    return out;
  } catch {
    return [];
  }
}

export interface FindEditorialPhotoOptions {
  userAgent?: string;
  fetchImpl?: typeof fetch;
  pexelsApiKey?: string;
  unsplashAccessKey?: string;
}

/**
 * Searches Pexels/Unsplash (when configured) and zero-key Openverse / Wikimedia Commons
 * for a colorful, recognizable editorial photograph or illustration, then validates
 * the binary image header so LinkedIn `/rest/images` accepts it cleanly.
 */
export async function findEditorialPhoto(
  rawQuery: string,
  opts: FindEditorialPhotoOptions = {},
): Promise<ValidatedImage | null> {
  const query = simplifyPhotoQuery(rawQuery);
  if (!query) return null;

  const fetchImpl = opts.fetchImpl ?? fetch;
  const userAgent = opts.userAgent ?? "LinkAdinEditorial/1.0";
  const pexelsKey = opts.pexelsApiKey ?? process.env.PEXELS_API_KEY?.trim() ?? "";
  const unsplashKey = opts.unsplashAccessKey ?? process.env.UNSPLASH_ACCESS_KEY?.trim() ?? "";

  const tiers: (() => Promise<ExtractedImage[]>)[] = [];
  if (pexelsKey) tiers.push(() => searchPexels(query, pexelsKey, fetchImpl));
  if (unsplashKey) tiers.push(() => searchUnsplash(query, unsplashKey, fetchImpl));
  tiers.push(() => searchOpenverse(query, userAgent, fetchImpl));
  tiers.push(() => searchWikimediaCommons(query, userAgent, fetchImpl));

  for (const runTier of tiers) {
    const candidates = await runTier();
    if (!candidates.length) continue;
    const validated = await validateCandidateImages(candidates.slice(0, 5), userAgent, fetchImpl);
    if (validated.length > 0) return validated[0];
  }

  return null;
}
