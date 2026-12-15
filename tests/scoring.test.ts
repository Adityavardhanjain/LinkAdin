import { describe, expect, it } from "vitest";
import {
  computeRelevance,
  computeTrendingSignal,
  credibilityScore,
  decideEligibility,
  evaluateGates,
  mergeAssessment,
  normalizeWeights,
  prescoreDimensions,
  recencyScore,
  selectForDrafting,
  weightedTotal,
} from "@/server/services/scoring";
import { DEFAULT_WEIGHTS } from "@/server/defaults";

const pillars = [
  { id: "ai", keywords: ["llm", "retrieval augmented", "inference", "quantization"], priority: 100, active: true },
  { id: "space", keywords: ["isro", "spacecraft", "propulsion"], priority: 50, active: true },
  { id: "off", keywords: ["llm"], priority: 100, active: false },
];

const strongDims = { novelty: 90, research_quality: 90, relevance: 90, technical_depth: 90, discussion_potential: 90, non_repetition: 100 };
const fullDossier = { status: "ready" as const, primaryFetched: true, verifiedFindings: 4, unverifiedFindings: 0 };

describe("normalizeWeights", () => {
  it("returns defaults normalised to 1 when nothing is provided", () => {
    const w = normalizeWeights(undefined);
    const sum = Object.values(w).reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(1, 10);
    expect(w.research_quality).toBeCloseTo(DEFAULT_WEIGHTS.research_quality / Object.values(DEFAULT_WEIGHTS).reduce((a, b) => a + b, 0));
  });

  it("normalises arbitrary positive weights and ignores invalid values", () => {
    const w = normalizeWeights({ novelty: 50, research_quality: 50, relevance: 0, technical_depth: 0, discussion_potential: 0, non_repetition: -5 as number });
    // non_repetition negative → falls back to default, then everything is normalised
    const sum = Object.values(w).reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(1, 10);
    expect(w.novelty).toBeCloseTo(w.research_quality);
    expect(w.relevance).toBe(0);
  });

  it("falls back to defaults when all weights are zero", () => {
    const w = normalizeWeights({ novelty: 0, research_quality: 0, relevance: 0, technical_depth: 0, discussion_potential: 0, non_repetition: 0 });
    expect(Object.values(w).reduce((a, b) => a + b, 0)).toBeCloseTo(1);
    expect(w.research_quality).toBeGreaterThan(0);
  });
});

describe("weightedTotal", () => {
  it("is the weighted mean of dimensions and clamps out-of-range values", () => {
    const w = normalizeWeights({ novelty: 1, research_quality: 1, relevance: 0, technical_depth: 0, discussion_potential: 0, non_repetition: 0 });
    expect(weightedTotal({ novelty: 80, research_quality: 60 }, w)).toBe(70);
    expect(weightedTotal({ novelty: 180, research_quality: -20 }, w)).toBe(50);
  });

  it("treats missing dimensions as zero", () => {
    expect(weightedTotal({}, normalizeWeights(undefined))).toBe(0);
  });
});

describe("heuristics", () => {
  it("scores relevance by keyword matches, weighted by pillar priority, ignoring inactive pillars", () => {
    const ai = computeRelevance("Faster LLM inference with quantization", "A study of retrieval augmented generation.", pillars);
    const space = computeRelevance("ISRO tests new spacecraft propulsion", "ISRO announced a propulsion test.", pillars);
    expect(ai.pillarId).toBe("ai");
    expect(ai.matched).toEqual(expect.arrayContaining(["llm", "inference", "quantization"]));
    expect(space.pillarId).toBe("space");
    // Same saturation, lower priority → lower score
    expect(space.score).toBeLessThan(ai.score);
    expect(computeRelevance("Gardening tips", "Tomatoes and basil", pillars).score).toBe(0);
  });

  it("uses whole-word matching (no substring false positives)", () => {
    expect(computeRelevance("Bullmq release notes", "", [{ id: "x", keywords: ["llm"], priority: 100, active: true }]).score).toBe(0);
  });

  it("credibility: primary > reputable > community, preprints penalised", () => {
    expect(credibilityScore("primary")).toBeGreaterThan(credibilityScore("reputable"));
    expect(credibilityScore("reputable")).toBeGreaterThan(credibilityScore("community"));
    expect(credibilityScore("primary", { preprint: true })).toBe(credibilityScore("primary") - 10);
  });

  it("recency decays linearly and handles unknown dates", () => {
    const now = new Date("2026-11-28T00:00:00Z");
    expect(recencyScore("2026-11-28T00:00:00Z", now, 10)).toBe(100);
    expect(recencyScore("2026-11-23T00:00:00Z", now, 10)).toBe(60);
    expect(recencyScore("2026-10-01T00:00:00Z", now, 10)).toBe(20);
    expect(recencyScore(null, now, 10)).toBe(50);
  });

  it("with default weights, realistic heuristics alone stay below the threshold", () => {
    // Max real credibility is 85 (primary source); novelty/depth are capped at 60 before assessment.
    const dims = prescoreDimensions({ relevance: 100, credibility: credibilityScore("primary"), recency: 100, nonRepetition: 100, summaryLength: 5000 });
    expect(weightedTotal(dims, normalizeWeights(undefined))).toBeLessThan(80);
  });

  it("an un-assessed topic is never eligible, even if custom weights push its heuristic total above the threshold", () => {
    const dims = prescoreDimensions({ relevance: 100, credibility: 85, recency: 100, nonRepetition: 100, summaryLength: 5000 });
    const relevanceOnly = normalizeWeights({ novelty: 0, research_quality: 0, relevance: 1, technical_depth: 0, discussion_potential: 0, non_repetition: 0 });
    const d = decideEligibility(dims, relevanceOnly, 80, { isDuplicate: false, llmAssessed: false, minResearchQuality: 60, requireDossier: false });
    expect(d.total).toBeGreaterThanOrEqual(80);
    expect(d.eligible).toBe(false);
    expect(d.gateFailures).toContain("not_assessed");
  });

  it("LLM assessment can lower research quality but never raise it above source credibility", () => {
    const merged = mergeAssessment({ research_quality: 45, relevance: 80, non_repetition: 100 }, { novelty: 90, technical_depth: 90, discussion_potential: 95, relevance: 90, evidence_strength: 100, rationale: "" });
    expect(merged.research_quality).toBeLessThanOrEqual(45);
    const lowered = mergeAssessment({ research_quality: 85, relevance: 80 }, { novelty: 50, technical_depth: 50, discussion_potential: 50, relevance: 50, evidence_strength: 10, rationale: "" });
    expect(lowered.research_quality).toBeLessThan(85);
  });

  it("computes trending momentum from Hacker News traction, multi-outlet coverage, <24h freshness, and mainstream tech buzz", () => {
    const hot = computeTrendingSignal({ hnPoints: 620, hnComments: 280, crossSourceCount: 2, ageHours: 14 });
    const quiet = computeTrendingSignal({ hnPoints: null, hnComments: null, crossSourceCount: 0, ageHours: 96 });
    const buzzOnly = computeTrendingSignal({ hnPoints: null, hnComments: null, crossSourceCount: 0, ageHours: 36, title: "Claude users demand clearer safety controls" });
    expect(hot).toBeGreaterThanOrEqual(80);
    expect(quiet).toBe(0);
    expect(buzzOnly).toBe(24);
  });
});

describe("gates & eligibility", () => {
  const w = normalizeWeights(undefined);
  const baseGates = { isDuplicate: false, llmAssessed: true, minResearchQuality: 60, requireDossier: true, dossier: fullDossier };

  it("a strong, verified topic is eligible at the default 80 threshold", () => {
    const d = decideEligibility(strongDims, w, 80, baseGates);
    expect(d.total).toBeGreaterThanOrEqual(80);
    expect(d.eligible).toBe(true);
    expect(d.gateFailures).toEqual([]);
  });

  it("high discussion/engagement potential never overrides weak research quality", () => {
    const dims = { ...strongDims, research_quality: 40, discussion_potential: 100, novelty: 100, relevance: 100, technical_depth: 100 };
    const d = decideEligibility(dims, w, 80, baseGates);
    expect(d.total).toBeGreaterThanOrEqual(80); // the weighted score alone would pass…
    expect(d.eligible).toBe(false); // …but the factual gate blocks it
    expect(d.gateFailures).toContain("research_quality");
  });

  it("requires a dossier with verified evidence and a reachable primary source", () => {
    expect(evaluateGates({ ...baseGates, dims: strongDims, dossier: null })).toContain("no_dossier");
    expect(evaluateGates({ ...baseGates, dims: strongDims, dossier: { ...fullDossier, primaryFetched: false } })).toContain("primary_unreachable");
    expect(evaluateGates({ ...baseGates, dims: strongDims, dossier: { ...fullDossier, verifiedFindings: 1 } })).toContain("too_few_verified_findings");
    expect(evaluateGates({ ...baseGates, dims: strongDims, dossier: { ...fullDossier, verifiedFindings: 2, unverifiedFindings: 3 } })).toContain("unverified_findings");
    expect(evaluateGates({ ...baseGates, dims: strongDims, dossier: { ...fullDossier, status: "insufficient_evidence" } })).toContain("dossier_insufficient");
  });

  it("duplicates and un-assessed topics are never eligible", () => {
    expect(decideEligibility(strongDims, w, 80, { ...baseGates, isDuplicate: true }).eligible).toBe(false);
    expect(decideEligibility(strongDims, w, 80, { ...baseGates, llmAssessed: false }).eligible).toBe(false);
  });

  it("respects an adjusted threshold", () => {
    const dims = { novelty: 75, research_quality: 80, relevance: 75, technical_depth: 75, discussion_potential: 70, non_repetition: 100 };
    expect(decideEligibility(dims, w, 80, baseGates).eligible).toBe(false);
    expect(decideEligibility(dims, w, 75, baseGates).eligible).toBe(true);
  });
});

describe("selectForDrafting — comfortable producing zero posts", () => {
  const topics = [
    { id: "a", total_score: 91, pillar_id: "ai" },
    { id: "b", total_score: 85, pillar_id: "space" },
    { id: "c", total_score: 83, pillar_id: "ai" },
  ];
  const opts = { maxDraftsPerDay: 2, draftsCreatedToday: 0, pendingDrafts: 0, maxPendingDrafts: 5, pillarShareGap: {} };

  it("returns nothing when there are no eligible topics", () => {
    expect(selectForDrafting([], opts)).toEqual([]);
  });

  it("respects the daily cap and the pending backlog", () => {
    expect(selectForDrafting(topics, opts).map((t) => t.id)).toEqual(["a", "b"]);
    expect(selectForDrafting(topics, { ...opts, draftsCreatedToday: 2 })).toEqual([]);
    expect(selectForDrafting(topics, { ...opts, pendingDrafts: 5 })).toEqual([]);
    expect(selectForDrafting(topics, { ...opts, maxDraftsPerDay: 0 })).toEqual([]);
  });

  it("favours under-represented pillars on near-ties", () => {
    const picked = selectForDrafting(topics, { ...opts, maxDraftsPerDay: 1, pillarShareGap: { space: 0.8, ai: -0.2 } });
    expect(picked[0].id).toBe("b");
  });
});
