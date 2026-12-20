/**
 * Unauthenticated parser for public Schema.org JSON-LD (`SocialMediaPosting`)
 * embedded on a member's own public LinkedIn post URL.
 * Uses no cookies, no login, and no anti-bot bypass.
 */

export interface PublicPostMetrics {
  reactions: number | null;
  comments: number | null;
  reposts: number | null;
  authorFollowers: number | null;
  canonicalUrl: string | null;
}

function asNonNegInt(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return Math.floor(value);
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const n = Number(value.trim());
    return Number.isSafeInteger(n) && n >= 0 ? n : null;
  }
  return null;
}

function extractStat(stats: unknown, typePattern: RegExp): number | null {
  const list = Array.isArray(stats) ? stats : stats && typeof stats === "object" ? [stats] : [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const interactionType = typeof rec.interactionType === "string" ? rec.interactionType : "";
    if (typePattern.test(interactionType)) {
      const count = asNonNegInt(rec.userInteractionCount);
      if (count !== null) return count;
    }
  }
  return null;
}

function isSocialMediaPosting(node: unknown): node is Record<string, unknown> {
  if (!node || typeof node !== "object") return false;
  const rec = node as Record<string, unknown>;
  const t = rec["@type"];
  if (t === "SocialMediaPosting") return true;
  if (Array.isArray(t) && t.includes("SocialMediaPosting")) return true;
  return false;
}

function findPostingNode(parsed: unknown): Record<string, unknown> | null {
  if (isSocialMediaPosting(parsed)) return parsed;
  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      const found = findPostingNode(item);
      if (found) return found;
    }
    return null;
  }
  if (parsed && typeof parsed === "object") {
    const graph = (parsed as Record<string, unknown>)["@graph"];
    if (Array.isArray(graph)) {
      for (const item of graph) {
        if (isSocialMediaPosting(item)) return item;
      }
    }
  }
  return null;
}

export function parseLinkedInPublicJsonLd(html: string): PublicPostMetrics | null {
  const scriptRe = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = scriptRe.exec(html)) !== null) {
    const raw = match[1]?.trim();
    if (!raw) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }
    const node = findPostingNode(parsed);
    if (!node) continue;

    const reactions = extractStat(node.interactionStatistic, /LikeAction/i);
    const commentsFromStat = extractStat(node.interactionStatistic, /CommentAction/i);
    const comments = commentsFromStat ?? asNonNegInt(node.commentCount);
    const reposts = extractStat(node.interactionStatistic, /ShareAction/i);

    if (reactions === null && comments === null) return null;

    const author = node.author && typeof node.author === "object" ? (node.author as Record<string, unknown>) : null;
    const authorFollowers = author ? extractStat(author.interactionStatistic, /FollowAction/i) : null;
    const canonicalUrl = typeof node["@id"] === "string" && node["@id"].startsWith("http") ? node["@id"] : null;

    return {
      reactions,
      comments,
      reposts,
      authorFollowers,
      canonicalUrl,
    };
  }
  return null;
}

export async function fetchLinkedInPublicMetrics(
  postUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<PublicPostMetrics | null> {
  const trimmed = postUrl.trim();
  if (!/^https:\/\/(www\.)?linkedin\.com\//i.test(trimmed)) return null;

  try {
    const res = await fetchImpl(trimmed, {
      method: "GET",
      headers: {
        "user-agent": "Mozilla/5.0 (compatible; LinkAdinMetrics/1.0)",
        accept: "text/html",
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const html = await res.text();
    return parseLinkedInPublicJsonLd(html);
  } catch {
    return null;
  }
}
