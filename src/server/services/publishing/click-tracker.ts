import { sha256 } from "@/lib/crypto";

const BOT_UA_RE =
  /(linkedinbot|bot\b|crawler|spider|slurp|preview|facebookexternalhit|slackbot|twitterbot|whatsapp|discordbot|telegrambot|applebot|bingpreview|embedly|quora link preview|pinterest|headlesschrome|phantomjs|curl\/|wget\/|python-requests|go-http-client|axios\/|node-fetch|undici)/i;

/** Returns true for link-preview crawlers, bots, and non-browser HTTP clients. */
export function isBotUserAgent(ua: string | null | undefined): boolean {
  if (!ua || ua.trim().length < 12) return true;
  return BOT_UA_RE.test(ua);
}

/** Privacy-safe visitor fingerprint (salted SHA-256 prefix; never stores raw IPs). */
export function computeVisitorHash(ip: string, ua: string, salt: string): string {
  return sha256(`v1:${ip.trim()}:${ua.trim()}:${salt}`).slice(0, 16);
}

export interface ClickStats {
  total_clicks: number;
  unique_clicks: number;
  visitors: string[];
  last_clicked_at: string | null;
}

export function recordClickInStats(prev: Partial<ClickStats> | undefined, visitorHash: string, nowIso: string): ClickStats {
  const visitors = Array.isArray(prev?.visitors) ? [...prev.visitors] : [];
  const isNew = !visitors.includes(visitorHash);
  if (isNew) {
    visitors.push(visitorHash);
    if (visitors.length > 1000) visitors.shift();
  }
  return {
    total_clicks: (typeof prev?.total_clicks === "number" ? prev.total_clicks : 0) + 1,
    unique_clicks: (typeof prev?.unique_clicks === "number" ? prev.unique_clicks : 0) + (isNew ? 1 : 0),
    visitors,
    last_clicked_at: nowIso,
  };
}

/**
 * Replaces raw source URLs in the outbound LinkedIn post text with first-party
 * tracked redirect URLs (`{appUrl}/go/{draftId}/{idx}`) at publish time.
 * Keeps `draft.content` untouched so QA and approval hashes stay pure.
 */
export function rewriteLinksForTracking(
  finalText: string,
  appUrl: string,
  draftId: string,
  sourceUrls: string[],
): string {
  const base = appUrl.replace(/\/+$/, "");
  if (!base || !/^https?:\/\//.test(base) || base.includes("localhost")) return finalText;
  let out = finalText;
  sourceUrls.forEach((rawUrl, idx) => {
    if (!rawUrl) return;
    const tracked = `${base}/go/${draftId}/${idx}`;
    out = out.split(rawUrl).join(tracked);
  });
  return out;
}
