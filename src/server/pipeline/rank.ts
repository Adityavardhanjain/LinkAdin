import "server-only";
import { z } from "zod";
import { isLlmConfigured } from "@/lib/env";
import type { ContentPillar, ScoreBreakdown, ScoreDimension, Topic } from "@/lib/types";
import { truncate } from "@/lib/text";
import { detectDuplicate, nonRepetitionScore, type HistoryItem } from "@/server/services/dedup";
import {
  computeRelevance,
  computeTrendingSignal,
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
  return `You are the editorial selector for a sharp, widely read tech practitioner on LinkedIn. Your goal is to surface TOPICAL, TRENDING TECH stories that software engineers, founders, PMs, and tech leaders are actively talking about right now — stories that spark genuine Reposts, Comments, and Likes while having real substance behind the headline.

Author pillars:
${profile}

Rate each candidate topic from 0-100 on:
- novelty: timeliness and news momentum RIGHT NOW — major AI model/product launches, trending developer tools, notable Big Tech or startup moves, major cloud/security outages or postmortems, open-source shifts, or hardware breakthroughs happening in the last 24-72 hours.
- technical_depth: is there concrete substance, a real product/engineering trade-off, or an interesting mechanism worth unpacking intelligently (not empty PR fluff)?
- discussion_potential (CRITICAL — score strictly for LINKEDIN REPOSTS, COMMENTS & LIKES IN TECH):
  * Score 90-100 for topical, buzzy mainstream tech stories with real substance behind the headline that the broad tech crowd on LinkedIn actively debates TODAY: frontier AI launches (GPT/OpenAI, Claude/Anthropic, Gemini/Google, DeepSeek, Llama/Meta), major Apple/NVIDIA/Microsoft/GitHub/Cloudflare/Cursor shifts, big security breaches/outages, or viral open-source dev tools. Pay strong attention to TRENDING SIGNALS (high Hacker News points/comments or multiple outlets covering the story).
  * Score 55-72 for solid but narrower single-company internal infrastructure posts or routine science/space updates that are interesting to specialists but not top-of-mind across tech feeds today.
  * Score <= 25 for dry academic benchmarks, obscure research model names, minor point-release changelogs, or routine corporate press releases with no debate angle.
- relevance: fit with the author's tech-first pillars.
- evidence_strength: concrete facts, numbers, or primary technical details in the excerpt.

Use only the information given. In "rationale", state in 1-2 sentences why this is (or is not) a timely, high-engagement LinkedIn tech topic right now.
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
  const recentDupWindow = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const [{ data: published }, { data: covered }, { data: crossDups }] = await Promise.all([
    ctx.db.from("published_posts").select("id, content").eq("user_id", ctx.userId).gte("published_at", since),
    ctx.db
      .from("topics")
      .select("id, title, canonical_url, summary")
      .eq("user_id", ctx.userId)
      .in("status", ["drafting", "drafted"])
      .gte("discovered_at", since),
    ctx.db
      .from("topics")
      .select("duplicate_of")
      .eq("user_id", ctx.userId)
      .eq("status", "duplicate")
      .not("duplicate_of", "is", null)
      .gte("discovered_at", recentDupWindow),
  ]);
  const crossSourceMap = new Map<string, number>();
  for (const row of crossDups ?? []) {
    const targetId = row.duplicate_of as string | null;
    if (targetId) crossSourceMap.set(targetId, (crossSourceMap.get(targetId) ?? 0) + 1);
  }
  const history: HistoryItem[] = [
    ...(published ?? []).map((p) => ({ id: p.id, title: (p.content as string).split("\n")[0], text: p.content, kind: "published_post" as const })),
    ...(covered ?? []).map((t) => ({ id: t.id, title: t.title, canonical_url: t.canonical_url, text: t.summary, kind: "draft" as const })),
  ];

  type Scored = { topic: Topic; dims: Partial<Record<ScoreDimension, number>>; prescore: number; dupReason: string | null; signals: Record<string, unknown>; trendingBoost: number };
  const scored: Scored[] = topics.map((topic) => {
    const prior = (topic.score_breakdown as ScoreBreakdown)?.signals ?? {};
    const rel = computeRelevance(topic.title, topic.summary, pillars, topic.pillar_id);
    const dup = detectDuplicate({ id: topic.id, title: topic.title, url: topic.url, summary: topic.summary }, history);
    const hnPoints = typeof prior.hnPoints === "number" ? prior.hnPoints : null;
    const hnComments = typeof prior.hnComments === "number" ? prior.hnComments : null;
    const crossSourceCount = crossSourceMap.get(topic.id) ?? 0;
    const ageHours = topic.published_at ? (now.getTime() - new Date(topic.published_at).getTime()) / 3_600_000 : null;
    const trendingBoost = computeTrendingSignal({ hnPoints, hnComments, crossSourceCount, ageHours, title: topic.title });
    // High-traction Hacker News stories have minimal feed summaries ("Discussed on Hacker News..."); give them a floor relevance so the LLM assesses them.
    const effectiveRelevance = hnPoints && hnPoints >= 250 ? Math.max(rel.score, 45) : rel.score;
    const dims = prescoreDimensions({
      relevance: effectiveRelevance,
      credibility: credibilityScore(topic.source_credibility, { preprint: prior.preprint === true }),
      recency: recencyScore(topic.published_at, now, prefs.topic_max_age_days),
      nonRepetition: nonRepetitionScore(dup.maxSimilarity),
      summaryLength: topic.summary.length,
      trendingBoost,
    });
    return {
      topic: { ...topic, pillar_id: rel.pillarId ?? topic.pillar_id, matched_keywords: rel.matched },
      dims,
      prescore: weightedTotal(dims, weights),
      dupReason: dup.isDuplicate ? dup.reason : null,
      trendingBoost,
      signals: {
        ...prior,
        cross_source_mentions: crossSourceCount,
        trending_signal: trendingBoost,
        max_similarity: Math.round(dup.maxSimilarity * 100) / 100,
        similar_to: dup.mostSimilar?.id ?? null,
      },
    };
  });

  // Choose candidates for LLM assessment: relevant (or actively trending), not duplicate, best pre-score + trending momentum.
  const llmReady = isLlmConfigured();
  const candidates = scored
    .filter((s) => !s.dupReason && ((s.dims.relevance ?? 0) >= 20 || s.trendingBoost >= 35))
    .sort((a, b) => b.prescore + b.trendingBoost * 0.15 - (a.prescore + a.trendingBoost * 0.15))
    .slice(0, llmReady ? assessTop : 0);

  const assessments = new Map<string, LlmTopicAssessment>();
  if (candidates.length) {
    const llm = ctx.llm();
    for (let i = 0; i < candidates.length; i += 5) {
      const batch = candidates.slice(i, i + 5);
      const refs = batch.map((s, j) => ({ ref: `T${i + j + 1}`, s }));
      const user = refs
        .map(({ ref, s }) => {
          const trendNotes: string[] = [];
          if (typeof s.signals.hnPoints === "number") {
            trendNotes.push(`Hacker News traction: ${s.signals.hnPoints} points, ${s.signals.hnComments ?? 0} comments`);
          }
          if (typeof s.signals.cross_source_mentions === "number" && s.signals.cross_source_mentions > 0) {
            trendNotes.push(`Covered by ${1 + s.signals.cross_source_mentions} tracked sources`);
          }
          const trendLine = trendNotes.length ? `\nTRENDING SIGNAL: ${trendNotes.join(" · ")}` : "";
          return `[${ref}] ${s.topic.title}\nSource: ${s.topic.source_name} (${s.topic.source_credibility})${s.signals.preprint ? " — preprint" : ""}\nPublished: ${s.topic.published_at ?? "unknown"}${trendLine}\nExcerpt: ${truncate(s.topic.summary, 1500)}`;
        })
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
