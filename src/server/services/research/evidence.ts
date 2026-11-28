import type { Credibility, DossierSource } from "@/lib/types";

/**
 * Evidence verification. Every finding the LLM extracts must carry a quote, and
 * that quote must actually appear in the text we retrieved from the cited source.
 * This is the core anti-fabrication mechanism: the model cannot invent evidence
 * that survives this check.
 */

export function normalizeForQuote(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u2018\u2019\u201A\u201B\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/[^\p{L}\p{N}%.\-'" ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export interface QuoteCheck {
  verified: boolean;
  method: "exact" | "fuzzy" | "none";
  coverage: number;
}

/**
 * Returns verified=true when the quote appears verbatim (after normalisation),
 * or when ≥ 85% of its word 4-grams appear in order-insensitive form (tolerates
 * minor punctuation/ellipsis differences). Quotes under 4 words must match exactly.
 */
export function verifyQuote(quote: string, sourceText: string): QuoteCheck {
  const q = normalizeForQuote(quote).replace(/^\.\.\.|\.\.\.$/g, "").trim();
  const s = normalizeForQuote(sourceText);
  if (!q || !s) return { verified: false, method: "none", coverage: 0 };
  if (s.includes(q)) return { verified: true, method: "exact", coverage: 1 };

  const words = q.split(" ").filter(Boolean);
  if (words.length < 6) return { verified: false, method: "none", coverage: 0 };
  const n = 4;
  const grams: string[] = [];
  for (let i = 0; i <= words.length - n; i++) grams.push(words.slice(i, i + n).join(" "));
  let found = 0;
  for (const g of grams) if (s.includes(g)) found++;
  const coverage = grams.length ? found / grams.length : 0;
  return { verified: coverage >= 0.85, method: coverage >= 0.85 ? "fuzzy" : "none", coverage };
}

export function sourceText(sources: DossierSource[], id: string | null | undefined): string | null {
  if (!id) return null;
  const s = sources.find((x) => x.id === id);
  return s && s.fetched ? s.excerpt : null;
}

export interface ResearchQualityInput {
  primaryCredibility: Credibility;
  primaryFetched: boolean;
  preprint: boolean;
  verifiedFindings: number;
  totalFindings: number;
  independentSourcesFetched: number;
  referencesPrimaryArtifact: boolean; // links to paper / repo / official release
}

/**
 * Post-dossier research quality in [0,100]. Deterministic and explainable —
 * it depends only on what was actually retrieved and verified.
 */
export function computeResearchQuality(i: ResearchQualityInput): { score: number; explanation: string[] } {
  const explanation: string[] = [];
  let score = 0;
  if (!i.primaryFetched) {
    explanation.push("Primary source could not be retrieved (+10)");
    score += 10;
  } else {
    const base = i.primaryCredibility === "primary" ? 45 : i.primaryCredibility === "reputable" ? 35 : 20;
    explanation.push(`Retrieved ${i.primaryCredibility} source (+${base})`);
    score += base;
  }
  if (i.totalFindings > 0) {
    const ratio = i.verifiedFindings / i.totalFindings;
    const pts = Math.round(30 * ratio * Math.min(1, i.verifiedFindings / 3));
    explanation.push(`${i.verifiedFindings}/${i.totalFindings} findings verified against source text (+${pts})`);
    score += pts;
    const unverified = i.totalFindings - i.verifiedFindings;
    if (unverified > 0) {
      explanation.push(`${unverified} unverified finding(s) (−${5 * unverified})`);
      score -= 5 * unverified;
    }
  } else {
    explanation.push("No findings extracted (+0)");
  }
  if (i.independentSourcesFetched > 0) {
    const pts = i.independentSourcesFetched >= 2 ? 15 : 10;
    explanation.push(`${i.independentSourcesFetched} independent/additional source(s) retrieved (+${pts})`);
    score += pts;
  }
  if (i.referencesPrimaryArtifact && i.primaryCredibility !== "primary") {
    explanation.push("Links to a primary artifact (paper, repo, official release) (+10)");
    score += 10;
  }
  if (i.preprint) {
    explanation.push("Preprint — not peer reviewed (−5)");
    score -= 5;
  }
  return { score: Math.max(0, Math.min(100, Math.round(score))), explanation };
}

const PRIMARY_HOSTS = [
  /(^|\.)arxiv\.org$/, /(^|\.)doi\.org$/, /(^|\.)github\.com$/, /(^|\.)openreview\.net$/, /(^|\.)nasa\.gov$/,
  /(^|\.)esa\.int$/, /(^|\.)isro\.gov\.in$/, /(^|\.)nature\.com$/, /(^|\.)science\.org$/, /(^|\.)acm\.org$/,
  /(^|\.)ieee\.org$/, /(^|\.)aclanthology\.org$/, /(^|\.)proceedings\.(mlr|neurips)\.(press|cc)$/,
  /(^|\.)huggingface\.co$/, /(^|\.)usenix\.org$/, /(^|\.)vldb\.org$/, /(^|\.)biorxiv\.org$/, /(^|\.)pnas\.org$/,
];

export function isPrimaryArtifactUrl(url: string): boolean {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    if (!PRIMARY_HOSTS.some((re) => re.test(host))) return false;
    // Exclude generic landing pages
    return u.pathname.length > 1;
  } catch {
    return false;
  }
}
