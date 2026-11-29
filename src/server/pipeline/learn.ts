import "server-only";
import { z } from "zod";
import type { LearnedRule, PostMetrics, PublishedPost, StyleProfile, SuggestedAvoidPhrase } from "@/lib/types";
import { truncate } from "@/lib/text";
import { aggregateRemovedPhrases, type EditDiff } from "@/server/services/writing/edit-diff";
import { loadPillars, loadStyle, RunLogger, type PipelineCtx } from "./context";

const rulesSchema = z.object({
  rules: z.array(z.object({ rule: z.string().min(5).max(300), evidence_count: z.number().int().min(1).max(100) })).max(15),
});

const LEARN_SYSTEM = `You refine an author's writing rules for their LinkedIn editorial engine every week.
You receive:
1. Current learned rules.
2. Pairs of GENERATED vs. APPROVED posts showing how the author edits AI drafts.
3. Optional: Published post performance data (impressions, reactions, comments, reposts, engagement rate, pillar, format, opening line) when available.

Produce an updated list of at most 12 concise, actionable writing rules (imperative, ≤ 25 words each) that will be injected into future writing prompts:
- Prioritize patterns supported by at least 2 edits OR consistent performance differences across at least 3 measured posts.
- NEVER recommend clickbait, engagement bait, generic questions, hype, or sacrificing technical depth/accuracy for reach. Only refine structure, opening clarity, pacing, depth, and framing.
- Drop existing rules that recent edits or data contradict.
- Do not invent preferences not supported by the data provided.
Return JSON: {"rules":[{"rule","evidence_count"}]}`;

/**
 * Weekly Sunday learning job:
 * 1. Deterministic: phrases removed ≥2 times become avoid-list suggestions.
 * 2. Analytics + Edits: combines edit diffs with published post performance
 *    (when metrics exist) to refine the learned rules injected into every writing prompt.
 * The author can review/disable every learned rule in Writing Profile → Learning.
 */
export async function learnFromEdits(ctx: PipelineCtx) {
  const run = await RunLogger.start(ctx, "learn");
  const style = await loadStyle(ctx);
  const pillars = await loadPillars(ctx, false);
  const pillarName = new Map(pillars.map((p) => [p.id, p.name]));

  const [{ data: events }, { data: posts }, { data: metrics }] = await Promise.all([
    ctx.db
      .from("feedback_events")
      .select("draft_id, details, created_at")
      .eq("user_id", ctx.userId)
      .eq("kind", "draft_approved")
      .order("created_at", { ascending: false })
      .limit(40),
    ctx.db
      .from("published_posts")
      .select("id, pillar_id, format, content, published_at")
      .eq("user_id", ctx.userId)
      .order("published_at", { ascending: false })
      .limit(40),
    ctx.db
      .from("post_metrics")
      .select("*")
      .eq("user_id", ctx.userId)
      .order("captured_at", { ascending: false })
      .limit(200),
  ]);

  const edited = (events ?? []).filter((e) => (e.details as { diff?: EditDiff })?.diff?.changed);
  const diffs = edited.map((e) => (e.details as { diff: EditDiff }).diff);
  const suggestions: SuggestedAvoidPhrase[] = aggregateRemovedPhrases(diffs, style.avoid_phrases);

  // Latest metrics snapshot per published post.
  const latestMetrics = new Map<string, PostMetrics>();
  for (const m of (metrics ?? []) as PostMetrics[]) {
    if (!latestMetrics.has(m.published_post_id)) latestMetrics.set(m.published_post_id, m);
  }
  const measuredPosts = ((posts ?? []) as PublishedPost[])
    .map((p) => {
      const m = latestMetrics.get(p.id);
      if (!m || m.impressions === null || m.impressions === 0) return null;
      const eng = (m.reactions ?? 0) + (m.comments ?? 0) + (m.reposts ?? 0);
      return {
        pillar: p.pillar_id ? pillarName.get(p.pillar_id) ?? "Unassigned" : "Unassigned",
        format: p.format ?? "unknown",
        chars: p.content.length,
        opening: truncate(p.content.split("\n").find((l) => l.trim()) ?? "", 180),
        impressions: m.impressions,
        reactions: m.reactions ?? 0,
        comments: m.comments ?? 0,
        reposts: m.reposts ?? 0,
        engRatePct: Math.round((eng / m.impressions) * 10000) / 100,
        source: m.data_source,
      };
    })
    .filter((x): x is NonNullable<typeof x> => !!x)
    .sort((a, b) => b.engRatePct - a.engRatePct);

  const pairs = edited
    .slice(0, 10)
    .map((e) => {
      const d = e.details as { generated?: string; approved?: string };
      return { generated: d.generated ?? "", approved: d.approved ?? "" };
    })
    .filter((p) => p.generated && p.approved);

  let rules: LearnedRule[] = style.learned_rules;
  if (pairs.length >= 2 || measuredPosts.length >= 3) {
    try {
      const editsSection = pairs.length
        ? pairs
            .map((p, i) => `=== EDIT ${i + 1} ===\nGENERATED:\n${truncate(p.generated, 2000)}\n\nAPPROVED:\n${truncate(p.approved, 2000)}`)
            .join("\n\n")
        : "(fewer than 2 edited drafts so far)";

      const analyticsSection = measuredPosts.length >= 3
        ? measuredPosts
            .slice(0, 20)
            .map(
              (p, i) =>
                `${i + 1}. [${p.pillar} | ${p.format} | ${p.chars} chars] ${p.impressions} impr, ${p.reactions} react, ${p.comments} comm, ${p.reposts} reposts (${p.engRatePct}% eng, ${p.source})\n   Opening: "${p.opening}"`,
            )
            .join("\n")
        : "(fewer than 3 published posts with metrics so far)";

      const user = `CURRENT RULES\n${style.learned_rules.filter((r) => r.active).map((r) => `- ${r.rule} (evidence ${r.evidence_count})`).join("\n") || "(none)"}\n\nAUTHOR EDITS\n${editsSection}\n\nPUBLISHED POST ANALYTICS (sorted by engagement rate)\n${analyticsSection}`;

      const { data } = await ctx.llm().completeJson(
        { system: LEARN_SYSTEM, messages: [{ role: "user", content: user }], temperature: 0.2, maxTokens: 1500 },
        rulesSchema,
      );
      const now = new Date().toISOString();
      const disabled = new Set(style.learned_rules.filter((r) => !r.active).map((r) => r.rule.toLowerCase()));
      rules = [
        ...data.rules.filter((r) => !disabled.has(r.rule.toLowerCase())).map((r) => ({ rule: r.rule, evidence_count: r.evidence_count, created_at: now, active: true })),
        // Keep rules the user explicitly disabled so they are not re-learned.
        ...style.learned_rules.filter((r) => !r.active),
      ];
    } catch (e) {
      run.error(e, "Rule distillation");
    }
  }

  const update: Partial<StyleProfile> = { suggested_avoid_phrases: suggestions, learned_rules: rules, version: style.version + 1 };
  await ctx.db.from("style_profiles").update(update).eq("user_id", ctx.userId);
  await ctx.db.from("feedback_events").insert({
    user_id: ctx.userId,
    kind: "rules_learned",
    details: { rules: rules.length, suggestions: suggestions.length, edits_considered: edited.length, analytics_posts_considered: measuredPosts.length },
  });
  return run.finish({
    editsConsidered: edited.length,
    analyticsPostsConsidered: measuredPosts.length,
    rules: rules.filter((r) => r.active).length,
    avoidSuggestions: suggestions.length,
  });
}
