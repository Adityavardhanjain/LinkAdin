import { normalizeWhitespace } from "@/lib/text";

/**
 * Lightweight, dependency-free HTML → text extraction for source pages.
 * Prefers <article>/<main>; strips scripts, navigation and boilerplate.
 */

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—",
  hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", copy: "©", reg: "®", trade: "™",
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

export function htmlToText(html: string): string {
  const stripped = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|iframe|template|form)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/blockquote|\/section|\/article)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  return decodeEntities(stripped)
    .split("\n")
    .map((l) => normalizeWhitespace(l))
    .filter(Boolean)
    .join("\n");
}

function firstMatch(html: string, re: RegExp): string | null {
  const m = html.match(re);
  return m ? decodeEntities(m[1]).trim() : null;
}

function meta(html: string, names: string[]): string | null {
  for (const n of names) {
    const re1 = new RegExp(`<meta[^>]+(?:name|property)=["']${n}["'][^>]*content=["']([^"']*)["']`, "i");
    const re2 = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:name|property)=["']${n}["']`, "i");
    const v = firstMatch(html, re1) ?? firstMatch(html, re2);
    if (v) return v;
  }
  return null;
}

export interface ExtractedImage {
  url: string;
  alt: string;
  source: "og" | "twitter" | "figure";
}

export interface ExtractedPage {
  title: string | null;
  description: string | null;
  publishedAt: string | null;
  text: string;
  links: { url: string; text: string }[];
  images: ExtractedImage[];
}

const SKIP_IMAGE_RE =
  /(\.(svg|ico)(\?|$)|favicon|sprite|avatar|profile[-_]?pic|logo[-_.]|badge|button|pixel|tracker|1x1|spacer|gravatar|emoji|shields\.io|\/icons?\/|\/social\/|static\/browse|bibsonomy|mendeley|reddit|facebook|linkedin|twitter[-_]?icon|share[-_]?icon|author[-_]?photo|opengraph\.githubassets\.com|default[-_]?og|site[-_]?og|usenix_\d+_og|hq_building|[?&]crop=1\b)/i;

function isCandidateImageUrl(url: string): boolean {
  if (!/^https?:\/\//.test(url)) return false;
  if (SKIP_IMAGE_RE.test(url)) return false;
  return true;
}

export function extractPage(html: string, baseUrl: string, maxChars = 24000): ExtractedPage {
  const region =
    html.match(/<article[\s\S]*?<\/article>/i)?.[0] ??
    html.match(/<main[\s\S]*?<\/main>/i)?.[0] ??
    html.match(/<body[\s\S]*?<\/body>/i)?.[0] ??
    html;
  const cleanedRegion = region.replace(/<(nav|header|footer|aside)[\s\S]*?<\/\1>/gi, " ");
  const text = htmlToText(cleanedRegion).slice(0, maxChars);

  const links: { url: string; text: string }[] = [];
  const seen = new Set<string>();
  for (const m of cleanedRegion.matchAll(/<a\s[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    try {
      const abs = new URL(decodeEntities(m[1]), baseUrl).toString();
      if (!/^https?:/.test(abs) || seen.has(abs)) continue;
      seen.add(abs);
      links.push({ url: abs, text: normalizeWhitespace(htmlToText(m[2])).slice(0, 200) });
    } catch {
      // ignore malformed hrefs
    }
  }

  const images: ExtractedImage[] = [];
  const seenImg = new Set<string>();
  const addImg = (raw: string | null, alt: string, source: ExtractedImage["source"]) => {
    if (!raw) return;
    try {
      const abs = new URL(decodeEntities(raw.trim()), baseUrl).toString();
      if (!isCandidateImageUrl(abs) || seenImg.has(abs)) return;
      seenImg.add(abs);
      images.push({ url: abs, alt: normalizeWhitespace(alt).slice(0, 200), source });
    } catch {
      // ignore malformed image URLs
    }
  };

  const ogAlt = meta(html, ["og:image:alt", "twitter:image:alt", "og:title"]) ?? "";
  addImg(meta(html, ["og:image", "og:image:secure_url"]), ogAlt, "og");
  addImg(meta(html, ["twitter:image", "twitter:image:src"]), ogAlt, "twitter");

  // Build a map of <figure> image src -> <figcaption> so architecture diagrams carry their real caption.
  const figureCaptions = new Map<string, string>();
  for (const fm of cleanedRegion.matchAll(/<figure[\s\S]*?<\/figure>/gi)) {
    const block = fm[0];
    const capMatch = block.match(/<figcaption[^>]*>([\s\S]*?)<\/figcaption>/i);
    const caption = capMatch ? normalizeWhitespace(htmlToText(capMatch[1])).slice(0, 200) : "";
    if (!caption) continue;
    for (const im of block.matchAll(/<img\s[^>]*>/gi)) {
      const s = firstMatch(im[0], /\b(?:data-lazy-src|data-src|src)=["']([^"']+)["']/i);
      if (s && !s.startsWith("data:")) figureCaptions.set(s, caption);
    }
  }

  // Extract figures / article images (architecture diagrams, telescope photos, product screenshots).
  for (const m of cleanedRegion.matchAll(/<img\s[^>]*>/gi)) {
    const tag = m[0];
    const rawSrc =
      firstMatch(tag, /\bdata-lazy-src=["']([^"']+)["']/i) ??
      firstMatch(tag, /\bdata-src=["']([^"']+)["']/i) ??
      firstMatch(tag, /\bsrc=["']([^"']+)["']/i);
    if (!rawSrc || rawSrc.startsWith("data:")) continue;
    const rawAlt = firstMatch(tag, /\balt=["']([^"']*)["']/i) ?? "";
    const alt = rawAlt.trim() || figureCaptions.get(rawSrc) || "";
    const width = Number(firstMatch(tag, /\bwidth=["']?(\d+)/i) ?? 0);
    const height = Number(firstMatch(tag, /\bheight=["']?(\d+)/i) ?? 0);
    if ((width > 0 && width < 220) || (height > 0 && height < 150)) continue;
    addImg(rawSrc, alt, "figure");
    if (images.length >= 8) break;
  }

  const published = meta(html, ["article:published_time", "citation_publication_date", "citation_date", "date", "dc.date"]);
  let publishedAt: string | null = null;
  if (published) {
    const d = new Date(published);
    publishedAt = Number.isNaN(d.getTime()) ? null : d.toISOString();
  }

  return {
    title: meta(html, ["og:title", "citation_title", "twitter:title"]) ?? firstMatch(html, /<title[^>]*>([\s\S]*?)<\/title>/i),
    description: meta(html, ["description", "og:description", "twitter:description"]),
    publishedAt,
    text,
    links: links.slice(0, 300),
    images,
  };
}
