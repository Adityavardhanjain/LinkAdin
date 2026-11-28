import type { AccountRegistryEntry } from "@/lib/types";
import { containsPhrase, normalizeForMatch } from "@/lib/text";

/**
 * Hashtags & mentions. The model may only *propose*; these functions enforce
 * the rules: 2–4 well-formed hashtags, and mentions only for registry accounts
 * that genuinely appear in the source material or post.
 */

export interface ProposedHashtag {
  tag: string;
  reason: string;
}

export function sanitizeHashtags(proposed: ProposedHashtag[], fallback: string[] = [], min = 2, max = 4): ProposedHashtag[] {
  const out: ProposedHashtag[] = [];
  const seen = new Set<string>();
  const push = (raw: string, reason: string) => {
    const tag = raw.replace(/^[#＃]+/, "").replace(/[^A-Za-z0-9]/g, "");
    if (!/^[A-Za-z][A-Za-z0-9]{1,49}$/.test(tag)) return;
    const key = tag.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ tag, reason: reason.trim() || "Relevant to the post topic." });
  };
  for (const p of proposed) {
    if (out.length >= max) break;
    push(p.tag, p.reason);
  }
  for (const f of fallback) {
    if (out.length >= min) break;
    push(f, "Default hashtag for this content pillar.");
  }
  return out.slice(0, max);
}

export interface MentionCandidate {
  account: AccountRegistryEntry;
  evidence: string;
}

/**
 * Pre-filters the registry to accounts that are actually referenced in the
 * dossier/source text (by name or alias) — topic overlap alone is not enough.
 */
export function findMentionCandidates(accounts: AccountRegistryEntry[], materialText: string, max = 8): MentionCandidate[] {
  const out: MentionCandidate[] = [];
  for (const a of accounts) {
    if (!a.active) continue;
    const names = [a.name, ...a.aliases].filter((n) => n.trim().length >= 2);
    const hit = names.find((n) => containsPhrase(materialText, n));
    if (!hit) continue;
    out.push({ account: a, evidence: `"${hit}" appears in the research material` });
    if (out.length >= max) break;
  }
  return out;
}

export interface ValidatedMention {
  accountId: string;
  reason: string;
  evidence: string;
  linkable: boolean; // has a verified URN → can become a real LinkedIn mention
}

export function validateMentions(
  proposed: { ref: string; reason: string }[],
  refMap: Map<string, MentionCandidate>,
  postText: string,
): ValidatedMention[] {
  const out: ValidatedMention[] = [];
  const seen = new Set<string>();
  for (const p of proposed) {
    const cand = refMap.get(p.ref);
    if (!cand || seen.has(cand.account.id)) continue;
    seen.add(cand.account.id);
    const inPost = [cand.account.name, ...cand.account.aliases].some((n) => containsPhrase(postText, n));
    out.push({
      accountId: cand.account.id,
      reason: p.reason.trim() || cand.account.reason,
      evidence: inPost ? `${cand.evidence}; named in the post` : `${cand.evidence}; not named in the post text yet`,
      linkable: !!(cand.account.urn_verified && cand.account.entity_urn),
    });
  }
  return out.slice(0, 3);
}

export function normalizeTagKey(tag: string): string {
  return normalizeForMatch(tag).replace(/\s+/g, "");
}
