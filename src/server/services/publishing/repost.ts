import { ymdInTz } from "@/lib/dates";
import { sanitizePostBody } from "@/server/services/writing/prompts";

export interface RepostRecord {
  reposted_at: string;
  repost_urn: string;
  commentary: string;
}

export interface RepostCandidate {
  publishedPostId: string;
  draftId: string | null;
  linkedinPostUrn: string;
  content: string;
  publishedAt: string;
  reactions: number;
  comments: number;
  reposts: number;
  repostHistory: RepostRecord[];
}

export interface SelectRepostOptions {
  now: Date;
  timeZone: string;
  maxRepostsPerDay?: number;
  minAgeHours?: number;
  cooldownDays?: number;
}

export interface SelectRepostResult {
  candidate: RepostCandidate | null;
  repostsToday: number;
  reason?: string;
}

const VALID_PARENT_URN = /^urn:li:(share|ugcPost):\d+$/;

function engagementScore(c: RepostCandidate): number {
  return c.reactions + c.comments * 3 + c.reposts * 4;
}

function lastRepostedMs(c: RepostCandidate): number {
  let latest = 0;
  for (const r of c.repostHistory) {
    const t = new Date(r.reposted_at).getTime();
    if (Number.isFinite(t) && t > latest) latest = t;
  }
  return latest;
}

/**
 * Selects the next older published post to natively reshare on LinkedIn:
 * - Enforces a daily cap (default 2 reposts/day in user's timezone, paired with 1 fresh morning post = 3/day).
 * - Skips posts younger than `minAgeHours` (default 24h) and posts reposted within `cooldownDays` (default 5d).
 * - Round-robins fewest-reposted posts first so every post gets boosted, breaking ties by highest engagement score.
 */
export function selectNextRepostCandidate(
  candidates: RepostCandidate[],
  opts: SelectRepostOptions,
): SelectRepostResult {
  const maxPerDay = opts.maxRepostsPerDay ?? 2;
  const minAgeMs = (opts.minAgeHours ?? 24) * 3_600_000;
  const cooldownMs = (opts.cooldownDays ?? 5) * 86_400_000;
  const nowMs = opts.now.getTime();
  const todayYmd = ymdInTz(opts.now, opts.timeZone);

  let repostsToday = 0;
  for (const c of candidates) {
    for (const r of c.repostHistory) {
      const dt = new Date(r.reposted_at);
      if (!Number.isNaN(dt.getTime()) && ymdInTz(dt, opts.timeZone) === todayYmd) {
        repostsToday++;
      }
    }
  }

  if (repostsToday >= maxPerDay) {
    return { candidate: null, repostsToday, reason: `Daily repost limit reached (${repostsToday}/${maxPerDay})` };
  }

  const eligible = candidates.filter((c) => {
    if (!VALID_PARENT_URN.test(c.linkedinPostUrn)) return false;
    const pubMs = new Date(c.publishedAt).getTime();
    if (!Number.isFinite(pubMs) || nowMs - pubMs < minAgeMs) return false;
    const lastMs = lastRepostedMs(c);
    if (lastMs > 0 && nowMs - lastMs < cooldownMs) return false;
    return true;
  });

  if (!eligible.length) {
    return { candidate: null, repostsToday, reason: "No older published posts currently outside the repost cooldown" };
  }

  eligible.sort((a, b) => {
    // 1. Fewest reposts first (round-robin fairness across catalog)
    const countDiff = a.repostHistory.length - b.repostHistory.length;
    if (countDiff !== 0) return countDiff;
    // 2. Highest engagement score first
    const scoreDiff = engagementScore(b) - engagementScore(a);
    if (scoreDiff !== 0) return scoreDiff;
    // 3. Oldest last-reposted (or oldest published) first
    const lastDiff = lastRepostedMs(a) - lastRepostedMs(b);
    if (lastDiff !== 0) return lastDiff;
    return new Date(a.publishedAt).getTime() - new Date(b.publishedAt).getTime();
  });

  return { candidate: eligible[0], repostsToday };
}

export function sanitizeRepostCommentary(raw: string): string {
  const preCleaned = raw
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/(^|\s)#[A-Za-z0-9_]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const cleaned = sanitizePostBody(preCleaned)
    .replace(/\s+/g, " ")
    .replace(/^["'“”]+|["'“”]+$/g, "")
    .trim();
  if (cleaned.length < 12) return "Worth revisiting this breakdown.";
  return cleaned.slice(0, 220).trim();
}
