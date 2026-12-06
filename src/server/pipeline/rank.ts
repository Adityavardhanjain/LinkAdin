import "server-only";
import { z } from "zod";
import { isLlmConfigured } from "@/lib/env";
import type { ContentPillar, ScoreBreakdown, ScoreDimension, Topic } from "@/lib/types";
import { truncate } from "@/lib/text";
import { detectDuplicate, nonRepetitionScore, type HistoryItem } from "@/server/services/dedup";
import {
  computeRelevance,
  credibilityScore,
  decideEligibility,
  mergeAssessment,
  normalizeWeights,
  prescoreDimensions,
  recencyScore,
  weightedTotal,
  type LlmTopicAssessment,
} from "@/server/services/scoring";
import { loadPillars, loadPreferences, must, RunLogger, type PipelineCtx } from "./context";

const assessmentSchema = z.object({
  assessments: z.array(
    z.object({
      ref: z.string(),
      novelty: z.number().min(0).max(100),
      technical_depth: z.number().min(0).max(100),
      discussion_potential: z.number().min(0).max(100),
      relevance: z.number().min(0).max(100),
      evidence_strength: z.number().min(0).max(100),
      rationale: z.string().max(1200),
    }),
  ),
});

function assessmentPrompt(pillars: ContentPillar[]) {
  const profile = pillars
    .map((p) => `- ${p.name} (priority ${p.priority}/100): ${p.description}`)
    .join("\n");
  return `You are the viral-yet-credible editorial selector for a top tech LinkedIn creator. Your goal is to pick CURRENT, HIGH-ENGAGEMENT stories that a broad LinkedIn tech/founder/engineer crowd will immediately understand, like, and repost — while staying 100% factually legitimate.

Author pillars:
${profile}

Rate each candidate topic from 0-100 on:
- novelty: fresh, current, real-world news, major AI/tech launches, viral open-source projects, wild experiments, major engineering incidents, or space milestones happening RIGHT NOW.
- technical_depth: is there a real, interesting "how it works" or "why this matters" substance behind the headline (not empty PR fluff)?
- discussion_potential (CRITICAL — score strictly for BROAD LINKEDIN SHAREABILITY):
  * Score 85-100 ONLY if a normal software engineer, founder, PM, or tech-curious reader on LinkedIn would stop scrolling in 2 seconds and want to repost/discuss it (e.g., major OpenAI/Google/Anthropic/Meta launches, viral AI agents/tools, huge security breaches, dramatic cost/speed breakthroughs everyone feels, major NASA/ISRO/SpaceX milestones).
  * Score <= 30 for dry, hyper-niche academic preprints or narrow sub-problems (e.g., "Phase-Aware MoE Rank Balancing", "Linear Probe Transfer", "Quadrotor State Distillation", "Programmable ASIC Load Balancing"). If the title sounds like only PhD specialists in one subfield care, crush discussion_potential to <= 30!
- relevance: fit with the author's pillars.
- evidence_strength: concrete facts, numbers, or primary origin in the excerpt.

Use only the information given. In "rationale", give 1-2 crisp sentences on why a broad LinkedIn audience will (or won't) care and share this.
Return JSON: {"assessments":[{"ref","novelty","technical_depth","discussion_potential","relevance","evidence_strength","rationale"}]} with one entry per topic, using the given ref.`;
}

/**
 * Stage 2 — Topic ranking.
 * 1. Heuristic pre-score for every new topic (relevance, credibility, recency, repetition).
 * 2. LLM assessment for the most promising few (bounded cost).
 * 3. Shortlist topics above the shortlist threshold for dossier research.
 * Topics are never made "eligible" here — eligibility requires a verified dossier.
 */
export async function runRanking(ctx: PipelineCtx, opts: { limit?: number; assessTop?: number } = {}) {
  const run = await RunLogger.start(ctx, "rank");
  const limit = opts.limit ?? 80;
  const assessTop = opts.assessTop ?? 10;
  const prefs = await loadPreferences(ctx);
  const pillars = await loadPillars(ctx);
  const weights = normalizeWeights(prefs.scoring_weights);
  const now = new Date();

  const topics = must(
    await ctx.db
      .from("topics")
      .select("*")
      .eq("user_id", ctx.userId)
      .eq("status", "new")
      .order("discovered_at", { ascending: false })
      .limit(limit),
    "Load new topics",
  ) as Topic[];

  const since = new Date(Date.now() - 180 * 86_400_000).toISOString();
  const [{ data: published }, { data: covered }] = await Promise.all([
    ctx.db.from("published_posts").select("id, content").eq("user_id", ctx.userId).gte("published_at", since),
    ctx.db
      .from("topics")
      .select("id, title, canonical_url, summary")
      .eq("user_id", ctx.userId)
      .in("status", ["drafting", "drafted"])
      .gte("discovered_at", since),
  ]);
  const history: HistoryItem[] = [
    ...(published ?? []).map((p) => ({ id: p.id, title: (p.content as string).split("\n")[0], text: p.content, kind: "published_post" as const })),
    ...(covered ?? []).map((t) => ({ id: t.id, title: t.title, canonical_url: t.canonical_url, text: t.summary, kind: "draft" as const })),
  ];

  type Scored = { topic: Topic; dims: Partial<Record<ScoreDimension, number>>; prescore: number; dupReason: string | null; signals: Record<string, unknown> };
  const scored: Scored[] = topics.map((topic) => {
    const prior = (topic.score_breakdown as ScoreBreakdown)?.signals ?? {};
    const rel = computeRelevance(topic.title, topic.summary, pillars, topic.pillar_id);
    const dup = detectDuplicate({ id: topic.id, title: topic.title, url: topic.url, summary: topic.summary }, history);
    const dims = prescoreDimensions({
      relevance: rel.score,
      credibility: credibilityScore(topic.source_credibility, { preprint: prior.preprint === true }),
      recency: recencyScore(topic.published_at, now, prefs.topic_max_age_days),
      nonRepetition: nonRepetitionScore(dup.maxSimilarity),
      summaryLength: topic.summary.length,
    });
    return {
      topic: { ...topic, pillar_id: rel.pillarId ?? topic.pillar_id, matched_keywords: rel.matched },
      dims,
      prescore: weightedTotal(dims, weights),
      dupReason: dup.isDuplicate ? dup.reason : null,
      signals: { ...prior, max_similarity: Math.round(dup.maxSimilarity * 100) / 100, similar_to: dup.mostSimilar?.id ?? null },
    };
  });

  // Choose candidates for LLM assessment: relevant, not duplicate, best pre-score.
  const llmReady = isLlmConfigured();
  const candidates = scored
    .filter((s) => !s.dupReason && (s.dims.relevance ?? 0) >= 25)
    .sort((a, b) => b.prescore - a.prescore)
    .slice(0, llmReady ? assessTop : 0);

  const assessments = new Map<string, LlmTopicAssessment>();
  if (candidates.length) {
    const llm = ctx.llm();
    for (let i = 0; i < candidates.length; i += 5) {
      const batch = candidates.slice(i, i + 5);
      const refs = batch.map((s, j) => ({ ref: `T${i + j + 1}`, s }));
      const user = refs
        .map(
          ({ ref, s }) =>
            `[${ref}] ${s.topic.title}\nSource: ${s.topic.source_name} (${s.topic.source_credibility})${s.signals.preprint ? " — preprint" : ""}\nPublished: ${s.topic.published_at ?? "unknown"}\nExcerpt: ${truncate(s.topic.summary, 1500)}`,
        )
        .join("\n\n");
      try {
        const { data } = await llm.completeJson(
          { system: assessmentPrompt(pillars), messages: [{ role: "user", content: user }], temperature: 0.2, maxTokens: 2500 },
          assessmentSchema,
        );
        for (const a of data.assessments) {
          const match = refs.find((r) => r.ref === a.ref);
          if (match) assessments.set(match.s.topic.id, a);
        }
      } catch (e) {
        run.error(e, "LLM assessment batch");
      }
    }
  }

  const stats = { considered: topics.length, assessed: assessments.size, shortlisted: 0, scored: 0, duplicates: 0, llmConfigured: llmReady };

  for (const s of scored) {
    const a = assessments.get(s.topic.id);
    const dims = a ? mergeAssessment(s.dims, a) : s.dims;
    const decision = decideEligibility(dims, weights, prefs.shortlist_threshold, {
      isDuplicate: !!s.dupReason,
      llmAssessed: !!a,
      minResearchQuality: prefs.min_research_quality,
      requireDossier: false,
    });
    let status: Topic["status"] = "scored";
    if (s.dupReason) {
      status = "duplicate";
      stats.duplicates++;
    } else if (decision.eligible) {
      status = "shortlisted";
      stats.shortlisted++;
    } else {
      stats.scored++;
    }
    const breakdown: ScoreBreakdown = {
      dimensions: dims,
      weights,
      signals: s.signals,
      assessed_by_llm: !!a,
      phase: a ? "assessed" : "prescore",
    };
    const { error } = await ctx.db
      .from("topics")
      .update({
        status,
        pillar_id: s.topic.pillar_id,
        matched_keywords: s.topic.matched_keywords,
        score_breakdown: breakdown,
        total_score: decision.total,
        llm_assessed: !!a,
        eligible: false,
        gate_failures: decision.gateFailures,
        duplicate_reason: s.dupReason,
        scoring_rationale: a?.rationale ?? (llmReady ? "Heuristic score only (not among top candidates for assessment)." : "Heuristic score only — LLM not configured."),
        scored_at: now.toISOString(),
      })
      .eq("id", s.topic.id)
      .eq("user_id", ctx.userId);
    if (error) run.error(error.message, `Update topic ${s.topic.id}`);
  }

  return run.finish(stats);
}
