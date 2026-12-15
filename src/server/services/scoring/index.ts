import type { ContentPillar, Credibility, ScoreDimension, ScoringWeights } from "@/lib/types";
import { containsPhrase } from "@/lib/text";
import { DEFAULT_WEIGHTS } from "@/server/defaults";

/**
 * Topic scoring. Pure and deterministic given its inputs.
 *
 * Score = Σ weight_i × dimension_i  (dimensions in 0..100, weights normalised to 1)
 *
 * Eligibility = score ≥ threshold AND every mandatory gate passes. Gates are
 * evaluated independently of the weighted total, so a high discussion/engagement
 * dimension can never compensate for weak evidence.
 */

export const DIMENSIONS: { key: ScoreDimension; label: string; description: string }[] = [
  { key: "novelty", label: "Originality & novelty", description: "Is this genuinely new, or a rehash?" },
  { key: "research_quality", label: "Research quality", description: "Source credibility and verifiability of evidence." },
  { key: "relevance", label: "Relevance", description: "Fit with your content pillars and their priorities." },
  { key: "technical_depth", label: "Technical depth", description: "Is there substance to explain beyond a headline?" },
  { key: "discussion_potential", label: "Discussion potential", description: "Would thoughtful people want to discuss it?" },
  { key: "non_repetition", label: "Non-repetition", description: "Distance from what you've already covered." },
];

export function normalizeWeights(partial: Partial<ScoringWeights> | null | undefined): ScoringWeights {
  const merged: ScoringWeights = { ...DEFAULT_WEIGHTS };
  for (const d of DIMENSIONS) {
    const v = partial?.[d.key];
    if (typeof v === "number" && Number.isFinite(v) && v >= 0) merged[d.key] = v;
  }
  const sum = DIMENSIONS.reduce((acc, d) => acc + merged[d.key], 0);
  if (sum <= 0) return { ...DEFAULT_WEIGHTS };
  const out = { ...merged };
  for (const d of DIMENSIONS) out[d.key] = merged[d.key] / sum;
  return out;
}

const clamp = (n: number, lo = 0, hi = 100) => Math.min(hi, Math.max(lo, n));

export function weightedTotal(dims: Partial<Record<ScoreDimension, number>>, weights: ScoringWeights): number {
  let total = 0;
  for (const d of DIMENSIONS) total += weights[d.key] * clamp(dims[d.key] ?? 0);
  return Math.round(total * 100) / 100;
}

// ---------------------------------------------------------------------------
// Heuristic signals (used before LLM assessment and as a cross-check after)
// ---------------------------------------------------------------------------

export interface RelevanceResult {
  pillarId: string | null;
  score: number;
  matched: string[];
}

/** Keyword relevance, scaled by pillar priority. Title matches count double. */
export function computeRelevance(
  title: string,
  summary: string,
  pillars: Pick<ContentPillar, "id" | "keywords" | "priority" | "active">[],
  sourcePillarId?: string | null,
): RelevanceResult {
  let best: RelevanceResult = { pillarId: sourcePillarId ?? null, score: 0, matched: [] };
  for (const p of pillars) {
    if (!p.active) continue;
    const matched: string[] = [];
    let hits = 0;
    for (const kw of p.keywords) {
      if (containsPhrase(title, kw)) {
        hits += 2;
        matched.push(kw);
      } else if (containsPhrase(summary, kw)) {
        hits += 1;
        matched.push(kw);
      }
    }
    // Source pillar is a weak prior: a feed curated for a pillar is likely relevant to it.
    const prior = p.id === sourcePillarId ? 1 : 0;
    const raw = Math.min(1, (hits + prior) / 5); // 5 weighted hits saturates
    const score = Math.round(100 * raw * (0.4 + 0.6 * (p.priority / 100)));
    if (score > best.score) best = { pillarId: p.id, score, matched };
  }
  return best;
}

export function credibilityScore(credibility: Credibility, opts: { preprint?: boolean } = {}): number {
  const base = credibility === "primary" ? 85 : credibility === "reputable" ? 76 : 45;
  return clamp(base - (opts.preprint ? 10 : 0));
}

/** 100 for today, linearly decaying to 20 at maxAgeDays. Unknown date → 50. */
export function recencyScore(publishedAt: string | null, now: Date, maxAgeDays: number): number {
  if (!publishedAt) return 50;
  const ageDays = (now.getTime() - new Date(publishedAt).getTime()) / 86_400_000;
  if (ageDays < 0) return 90; // future-dated / timezone skew
  if (ageDays >= maxAgeDays) return 20;
  return Math.round(100 - (80 * ageDays) / maxAgeDays);
}

export interface PrescoreInput {
  relevance: number;
  credibility: number;
  recency: number;
  nonRepetition: number;
  summaryLength: number;
  /** Optional real-time momentum signal (0..100) from HN points/comments or multi-outlet coverage. */
  trendingBoost?: number;
}

/**
 * Cheap pre-score used to decide which topics deserve an LLM assessment.
 * Dimensions the heuristics cannot judge (novelty, depth, discussion) are capped
 * at 60 (or up to 68 with strong live trending momentum), so an un-assessed topic
 * still cannot pass the eligibility gate (`!llmAssessed` blocks eligibility).
 */
export function prescoreDimensions(i: PrescoreInput): Partial<Record<ScoreDimension, number>> {
  const trend = clamp(i.trendingBoost ?? 0, 0, 100);
  const depthProxy = clamp(30 + Math.min(30, i.summaryLength / 40) + Math.round(trend * 0.1));
  return {
    novelty: Math.min(65, Math.round(i.recency * 0.6 + trend * 0.12)),
    research_quality: i.credibility,
    relevance: i.relevance,
    technical_depth: Math.min(60, depthProxy),
    discussion_potential: Math.min(68, 48 + Math.round(trend * 0.2)),
    non_repetition: i.nonRepetition,
  };
}

const MAINSTREAM_TECH_BUZZ_RE =
  /\b(openai|chatgpt|gpt-?\d|anthropic|claude|gemini|deepmind|deepseek|apple|iphone|nvidia|meta|llama|microsoft|copilot|google|cursor|github|cloudflare|spacex|starship|breach|zero[- ]day|outage|open[- ]source|coding agent)\b/i;

/** Computes a 0..100 live momentum score from Hacker News traction, cross-outlet coverage, recency, and mainstream tech buzz. */
export function computeTrendingSignal(opts: {
  hnPoints?: number | null;
  hnComments?: number | null;
  crossSourceCount?: number;
  ageHours?: number | null;
  title?: string;
}): number {
  let score = 0;
  const pts = opts.hnPoints ?? 0;
  const comms = opts.hnComments ?? 0;
  const outlets = opts.crossSourceCount ?? 0;
  if (pts >= 800) score += 60;
  else if (pts >= 500) score += 48;
  else if (pts >= 300) score += 36;
  else if (pts >= 200) score += 24;

  if (comms >= 300) score += 22;
  else if (comms >= 120) score += 14;
  else if (comms >= 50) score += 8;

  if (outlets >= 3) score += 40;
  else if (outlets === 2) score += 28;
  else if (outlets === 1) score += 16;

  if (typeof opts.ageHours === "number" && opts.ageHours >= 0) {
    if (opts.ageHours <= 24) score += 18;
    else if (opts.ageHours <= 48) score += 10;
  }
  if (opts.title && MAINSTREAM_TECH_BUZZ_RE.test(opts.title)) {
    score += 14;
  }
  return clamp(score, 0, 100);
}

// ---------------------------------------------------------------------------
// LLM assessment merge
// ---------------------------------------------------------------------------

export interface LlmTopicAssessment {
  novelty: number;
  technical_depth: number;
  discussion_potential: number;
  relevance: number;
  evidence_strength: number;
  rationale: string;
}

export function mergeAssessment(
  heuristic: Partial<Record<ScoreDimension, number>>,
  a: LlmTopicAssessment,
): Partial<Record<ScoreDimension, number>> {
  return {
    novelty: clamp(a.novelty),
    technical_depth: clamp(a.technical_depth),
    discussion_potential: clamp(a.discussion_potential),
    relevance: Math.round(0.5 * (heuristic.relevance ?? 0) + 0.5 * clamp(a.relevance)),
    // Pre-dossier research quality: the LLM can lower it but never raise it above the source credibility.
    research_quality: Math.round(Math.min(heuristic.research_quality ?? 0, 0.6 * (heuristic.research_quality ?? 0) + 0.4 * clamp(a.evidence_strength))),
    non_repetition: heuristic.non_repetition ?? 100,
  };
}

// ---------------------------------------------------------------------------
// Gates
// ---------------------------------------------------------------------------

export interface GateInput {
  dims: Partial<Record<ScoreDimension, number>>;
  isDuplicate: boolean;
  llmAssessed: boolean;
  minResearchQuality: number;
  dossier?: {
    status: "ready" | "insufficient_evidence" | "failed";
    primaryFetched: boolean;
    verifiedFindings: number;
    unverifiedFindings: number;
  } | null;
  requireDossier: boolean;
}

export const GATE_LABELS: Record<string, string> = {
  duplicate: "Duplicate of an existing topic or post",
  not_assessed: "Not yet assessed in depth (heuristic score only)",
  research_quality: "Research quality below the minimum",
  no_dossier: "No research dossier yet",
  dossier_insufficient: "Dossier could not gather sufficient evidence",
  primary_unreachable: "Primary source could not be retrieved and checked",
  too_few_verified_findings: "Fewer than 2 findings verified against source text",
  unverified_findings: "Some findings could not be matched to source text",
};

export function evaluateGates(g: GateInput): string[] {
  const failures: string[] = [];
  if (g.isDuplicate) failures.push("duplicate");
  if (!g.llmAssessed) failures.push("not_assessed");
  if ((g.dims.research_quality ?? 0) < g.minResearchQuality) failures.push("research_quality");
  if (g.requireDossier) {
    if (!g.dossier) failures.push("no_dossier");
    else {
      if (g.dossier.status !== "ready") failures.push("dossier_insufficient");
      if (!g.dossier.primaryFetched) failures.push("primary_unreachable");
      if (g.dossier.verifiedFindings < 2) failures.push("too_few_verified_findings");
      if (g.dossier.unverifiedFindings > g.dossier.verifiedFindings) failures.push("unverified_findings");
    }
  }
  return failures;
}

export interface EligibilityDecision {
  total: number;
  eligible: boolean;
  gateFailures: string[];
  belowThreshold: boolean;
}

export function decideEligibility(
  dims: Partial<Record<ScoreDimension, number>>,
  weights: ScoringWeights,
  threshold: number,
  gates: Omit<GateInput, "dims">,
): EligibilityDecision {
  const total = weightedTotal(dims, weights);
  const gateFailures = evaluateGates({ ...gates, dims });
  const belowThreshold = total < threshold;
  return { total, eligible: !belowThreshold && gateFailures.length === 0, gateFailures, belowThreshold };
}

/**
 * Picks which eligible topics to draft today. Comfortable returning [].
 * Respects daily cap, pending backlog and pillar balance (under-represented
 * pillars win ties).
 */
export function selectForDrafting<T extends { id: string; total_score: number | null; pillar_id: string | null }>(
  eligible: T[],
  opts: {
    maxDraftsPerDay: number;
    draftsCreatedToday: number;
    pendingDrafts: number;
    maxPendingDrafts: number;
    pillarShareGap: Record<string, number>; // target_share - actual_share (positive = under-represented)
  },
): T[] {
  const capacity = Math.min(
    opts.maxDraftsPerDay - opts.draftsCreatedToday,
    opts.maxPendingDrafts - opts.pendingDrafts,
  );
  if (capacity <= 0 || eligible.length === 0) return [];
  const ranked = [...eligible].sort((a, b) => {
    const sa = (a.total_score ?? 0) + 10 * Math.max(0, opts.pillarShareGap[a.pillar_id ?? ""] ?? 0);
    const sb = (b.total_score ?? 0) + 10 * Math.max(0, opts.pillarShareGap[b.pillar_id ?? ""] ?? 0);
    return sb - sa;
  });
  return ranked.slice(0, capacity);
}
