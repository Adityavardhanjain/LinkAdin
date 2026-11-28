import { textSimilarity, titleSimilarity } from "@/lib/text";

/**
 * Duplicate & repetition detection. Pure functions: callers load candidate
 * history from the database and pass it in.
 */

const TRACKING_PARAMS = /^(utm_.*|fbclid|gclid|mc_cid|mc_eid|ref|ref_src|source|cmpid|campaign|igshid|_hsenc|_hsmi|s|si|share)$/i;

export function arxivId(url: string): string | null {
  const m = url.match(/arxiv\.org\/(?:abs|pdf|html)\/([a-z-]+(?:\.[A-Z]{2})?\/\d{7}|\d{4}\.\d{4,5})(?:v\d+)?/i);
  return m ? m[1].toLowerCase() : null;
}

/** Canonical form used for exact-duplicate detection and the unique (user_id, canonical_url) key. */
export function canonicalizeUrl(input: string): string {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return input.trim().toLowerCase();
  }
  const ax = arxivId(url.toString());
  if (ax) return `https://arxiv.org/abs/${ax}`;

  url.protocol = "https:";
  url.hostname = url.hostname.toLowerCase().replace(/^(www|m|amp)\./, "");
  url.hash = "";
  url.port = "";
  const kept = [...url.searchParams.entries()]
    .filter(([k]) => !TRACKING_PARAMS.test(k))
    .sort(([a], [b]) => a.localeCompare(b));
  url.search = "";
  for (const [k, v] of kept) url.searchParams.append(k, v);
  let path = url.pathname.replace(/\/amp\/?$/, "/").replace(/\/index\.html?$/, "/");
  if (path.length > 1) path = path.replace(/\/+$/, "");
  url.pathname = path;
  return url.toString();
}

export interface DedupCandidate {
  id?: string;
  title: string;
  url: string;
  summary?: string;
}

export interface HistoryItem {
  id: string;
  title: string;
  canonical_url?: string;
  text?: string; // summary or post content
  kind: "topic" | "published_post" | "draft";
}

export interface DuplicateResult {
  isDuplicate: boolean;
  duplicateOf: HistoryItem | null;
  reason: string | null;
  /** Highest similarity to anything in history in [0,1] — feeds the non-repetition score. */
  maxSimilarity: number;
  mostSimilar: HistoryItem | null;
}

export const DUPLICATE_TITLE_THRESHOLD = 0.72;
export const DUPLICATE_TEXT_THRESHOLD = 0.45;

export function detectDuplicate(candidate: DedupCandidate, history: HistoryItem[]): DuplicateResult {
  const canon = canonicalizeUrl(candidate.url);
  const candAx = arxivId(candidate.url);
  let maxSimilarity = 0;
  let mostSimilar: HistoryItem | null = null;

  for (const item of history) {
    if (candidate.id && item.id === candidate.id) continue;
    if (item.canonical_url && item.canonical_url === canon) {
      return { isDuplicate: true, duplicateOf: item, reason: "Same canonical URL", maxSimilarity: 1, mostSimilar: item };
    }
    if (candAx && item.canonical_url && arxivId(item.canonical_url) === candAx) {
      return { isDuplicate: true, duplicateOf: item, reason: "Same arXiv paper", maxSimilarity: 1, mostSimilar: item };
    }
    const tSim = titleSimilarity(candidate.title, item.title);
    // Published posts have no "title" in the same sense — compare against their text too.
    const bSim =
      candidate.summary && item.text && candidate.summary.length > 80 && item.text.length > 80
        ? textSimilarity(candidate.summary, item.text)
        : 0;
    const sim = Math.max(tSim, bSim);
    if (sim > maxSimilarity) {
      maxSimilarity = sim;
      mostSimilar = item;
    }
  }

  if (mostSimilar) {
    const tSim = titleSimilarity(candidate.title, mostSimilar.title);
    if (tSim >= DUPLICATE_TITLE_THRESHOLD) {
      return {
        isDuplicate: true,
        duplicateOf: mostSimilar,
        reason: `Title ${Math.round(tSim * 100)}% similar to existing ${mostSimilar.kind.replace("_", " ")}`,
        maxSimilarity,
        mostSimilar,
      };
    }
    if (maxSimilarity >= DUPLICATE_TEXT_THRESHOLD && mostSimilar.kind === "published_post") {
      return {
        isDuplicate: true,
        duplicateOf: mostSimilar,
        reason: `Content ${Math.round(maxSimilarity * 100)}% similar to a published post`,
        maxSimilarity,
        mostSimilar,
      };
    }
  }
  return { isDuplicate: false, duplicateOf: null, reason: null, maxSimilarity, mostSimilar };
}

/**
 * Non-repetition score in [0,100]. Unrelated → 100; near-duplicate → ~0.
 * Uses a convex curve so mild topical overlap (same field) is barely penalised.
 */
export function nonRepetitionScore(maxSimilarity: number): number {
  const s = Math.min(1, Math.max(0, maxSimilarity));
  if (s < 0.2) return 100;
  return Math.round(100 * Math.max(0, 1 - Math.pow((s - 0.2) / 0.6, 1.5)));
}

/** Detects a near-identical draft vs. previously published posts (pre-publish guard). */
export function findSimilarPublished(
  content: string,
  published: { id: string; content: string }[],
  threshold = DUPLICATE_TEXT_THRESHOLD,
): { id: string; similarity: number } | null {
  let best: { id: string; similarity: number } | null = null;
  for (const p of published) {
    const sim = textSimilarity(content, p.content);
    if (sim >= threshold && (!best || sim > best.similarity)) best = { id: p.id, similarity: sim };
  }
  return best;
}
