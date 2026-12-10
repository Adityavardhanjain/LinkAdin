import "server-only";
import { env } from "@/lib/env";
import { fetchJson, fetchWithTimeout } from "@/lib/http";
import { normalizeWhitespace, truncate } from "@/lib/text";
import { arxivId, canonicalizeUrl } from "@/server/services/dedup";
import { extractPage, htmlToText } from "./extract";
import { isPrimaryArtifactUrl } from "./evidence";
import { validateCandidateImages, type ValidatedImage } from "./image-validator";

/**
 * Retrieval of source material for dossiers. Everything returned here was
 * actually fetched over HTTP — no URL or text is ever generated.
 */

export interface RetrievedDoc {
  url: string;
  title: string | null;
  text: string;
  publishedAt: string | null;
  links: string[];
  imageUrl?: string | null;
  imageAlt?: string | null;
  images?: ValidatedImage[];
  ok: boolean;
  error?: string;
}

const MAX_TEXT = 20000;

async function fetchHtml(url: string): Promise<RetrievedDoc> {
  try {
    const res = await fetchWithTimeout(url, {
      headers: { "user-agent": env.researchUserAgent(), accept: "text/html,application/xhtml+xml" },
      timeoutMs: 15000,
      redirect: "follow",
    });
    if (!res.ok) return { url, title: null, text: "", publishedAt: null, links: [], ok: false, error: `HTTP ${res.status}` };
    const type = res.headers.get("content-type") ?? "";
    if (!/html|xml|text\/plain/.test(type)) {
      return { url, title: null, text: "", publishedAt: null, links: [], ok: false, error: `Unsupported content-type ${type}` };
    }
    const body = (await res.text()).slice(0, 3_000_000);
    if (type.includes("text/plain")) {
      return { url, title: null, text: body.slice(0, MAX_TEXT), publishedAt: null, links: [], ok: body.length > 200 };
    }
    const page = extractPage(body, res.url || url, MAX_TEXT);
    const validatedImages =
      page.text.length > 300 && page.images.length > 0
        ? await validateCandidateImages(page.images, env.researchUserAgent())
        : [];
    const bestImg = validatedImages[0] ?? null;
    return {
      url: res.url || url,
      title: page.title,
      text: page.text,
      publishedAt: page.publishedAt,
      links: page.links.map((l) => l.url),
      imageUrl: bestImg?.url ?? null,
      imageAlt: bestImg?.alt || page.title || null,
      images: validatedImages,
      ok: page.text.length > 300,
      error: page.text.length > 300 ? undefined : "Too little readable text (page may require JavaScript)",
    };
  } catch (e) {
    return { url, title: null, text: "", publishedAt: null, links: [], ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** arXiv: abstract from the official API + full text from arxiv.org/html when available. */
async function fetchArxiv(id: string): Promise<RetrievedDoc> {
  const absUrl = `https://arxiv.org/abs/${id}`;
  const html = await fetchHtml(`https://arxiv.org/html/${id}`);
  if (html.ok && html.text.length > 2000) return { ...html, url: absUrl };
  const abs = await fetchHtml(absUrl);
  return { ...abs, url: absUrl };
}

/** GitHub release notes via the REST API (the HTML page is mostly chrome). */
async function fetchGithubRelease(url: string): Promise<RetrievedDoc | null> {
  const m = url.match(/github\.com\/([\w.-]+)\/([\w.-]+)\/releases\/tag\/([^/?#]+)/);
  if (!m) return null;
  const headers: Record<string, string> = { accept: "application/vnd.github+json", "user-agent": env.researchUserAgent() };
  const token = env.githubToken();
  if (token) headers.authorization = `Bearer ${token}`;
  try {
    const r = await fetchJson<{ name: string | null; tag_name: string; body: string | null; published_at: string | null; html_url: string }>(
      `https://api.github.com/repos/${m[1]}/${m[2]}/releases/tags/${m[3]}`,
      { headers, timeoutMs: 15000 },
    );
    const text = normalizeWhitespace(r.body ?? "").slice(0, MAX_TEXT);
    const links = [...(r.body ?? "").matchAll(/https?:\/\/[^\s)>\]]+/g)].map((x) => x[0]);
    return { url: r.html_url, title: `${m[1]}/${m[2]} ${r.name ?? r.tag_name}`, text, publishedAt: r.published_at, links, ok: text.length > 100 };
  } catch (e) {
    return { url, title: null, text: "", publishedAt: null, links: [], ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function retrieveDocument(url: string): Promise<RetrievedDoc> {
  const ax = arxivId(url);
  if (ax) return fetchArxiv(ax);
  const gh = await fetchGithubRelease(url);
  if (gh) return gh;
  return fetchHtml(url);
}

/** Primary artifacts (papers, repos, official pages) linked from a page, excluding itself. */
export function primaryLinksFrom(doc: RetrievedDoc, selfCanonical: string, max = 2): string[] {
  const seen = new Set<string>([selfCanonical]);
  const out: string[] = [];
  for (const link of doc.links) {
    if (!isPrimaryArtifactUrl(link)) continue;
    if (/\/(login|signup|sponsors|topics|search|issues|pulls)(\/|$)|\.(png|jpe?g|gif|svg)$/i.test(link)) continue;
    const c = canonicalizeUrl(link);
    if (seen.has(c)) continue;
    seen.add(c);
    out.push(link);
    if (out.length >= max) break;
  }
  return out;
}

export interface HnDiscussion {
  url: string;
  title: string;
  points: number;
  excerpt: string;
}

/**
 * Finds a Hacker News discussion of the exact URL and pulls the top-level comment
 * text, which is useful for counterarguments. Treated as "discussion", never as evidence.
 */
export async function findHnDiscussion(url: string, knownThread?: string | null): Promise<HnDiscussion | null> {
  try {
    let objectId: string | null = knownThread?.match(/id=(\d+)/)?.[1] ?? null;
    let title = "";
    let points = 0;
    if (!objectId) {
      const params = new URLSearchParams({ query: url, restrictSearchableAttributes: "url", tags: "story", hitsPerPage: "3" });
      const res = await fetchJson<{ hits: { objectID: string; title: string; points: number; url: string | null }[] }>(
        `https://hn.algolia.com/api/v1/search?${params}`,
        { headers: { "user-agent": env.researchUserAgent() }, timeoutMs: 10000 },
      );
      const target = canonicalizeUrl(url);
      const hit = res.hits.filter((h) => h.url && canonicalizeUrl(h.url) === target).sort((a, b) => b.points - a.points)[0];
      if (!hit) return null;
      objectId = hit.objectID;
      title = hit.title;
      points = hit.points;
    }
    const item = await fetchJson<{ title: string | null; points: number | null; children: { text: string | null; points?: number | null }[] }>(
      `https://hn.algolia.com/api/v1/items/${objectId}`,
      { headers: { "user-agent": env.researchUserAgent() }, timeoutMs: 12000 },
    );
    const comments = (item.children ?? [])
      .map((c) => (c.text ? htmlToText(c.text) : ""))
      .filter((t) => t.length > 80)
      .slice(0, 12)
      .map((t) => `• ${truncate(t, 700)}`);
    if (!comments.length) return null;
    return {
      url: `https://news.ycombinator.com/item?id=${objectId}`,
      title: `Hacker News discussion: ${item.title ?? title}`,
      points: item.points ?? points,
      excerpt: comments.join("\n"),
    };
  } catch {
    return null;
  }
}
