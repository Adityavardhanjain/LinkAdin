import "server-only";
import { z } from "zod";
import type { LearnedRule, PostFormat, PostMetrics, PublishedPost, StyleProfile, SuggestedAvoidPhrase } from "@/lib/types";
import { truncate } from "@/lib/text";
import type { ClickStats } from "@/server/services/publishing/click-tracker";
import { aggregateRemovedPhrases, type EditDiff } from "@/server/services/writing/edit-diff";
import { loadPillars, loadStyle, RunLogger, type PipelineCtx } from "./context";

const VALID_FORMATS = ["technical_insight", "research_breakdown", "project_update", "commentary"] as const;

const evolutionSchema = z.object({
  rules: z.array(z.object({ rule: z.string().min(5).max(300), evidence_count: z.number().int().min(1).max(500) })).max(12),
  preferred_formats: z.array(z.enum(VALID_FORMATS)).max(4).optional(),
  recommended_max_length: z.number().int().min(700).max(1600).optional(),
  voice_refinement: z.string().min(40).max(1200).optional(),
  what_is_working_summary: z.string().max(1000).default(""),
});

const LEARN_SYSTEM = `You are the editorial performance analyst for a technical LinkedIn publishing engine.
You analyze historical post performance alongside the author's manual edits to distill concise writing rules.

Performance signals provided per post:
- Primary signal: LinkedIn post metrics (impressions, reactions, comments, reposts — entered manually or synced via API).
- Secondary signal (legacy posts with outbound links only): first-party tracked source clicks. Because current posts omit external URLs from the body, absence of clicks is normal and NEVER indicates poor performance.

Optimization objective:
- Identify patterns in topics, formats, lengths, and openings that earn genuine reactions, comments, and reposts while preserving technical accuracy and natural voice.
- Never recommend engagement bait, clichés, fabricated personal experience, or rigid templates.
- Produce:
  1. "rules": up to 12 concise writing rules (<= 25 words each) backed by the author's edits or measured post performance.
  2. "preferred_formats": ordered formats ONLY when >= 3 measured posts exist.
  3. "recommended_max_length": target body character count (800–1500) ONLY when >= 3 measured posts exist.
  4. "voice_refinement": a refined 2–3 sentence voice_description ONLY when >= 3 measured posts exist; omit otherwise.
  5. "what_is_working_summary": 1–3 sentences summarizing what the edits or measured metrics show.

Return ONLY valid JSON matching:
{"rules":[{"rule","evidence_count"}],"preferred_formats":[...],"recommended_max_length":1250,"voice_refinement":"...","what_is_working_summary":"..."}`;

export interface MeasuredPost {
  id: string;
  publishedAt: string;
  pillar: string;
  format: string;
  chars: number;
  lengthBucket: "short (<900)" | "medium (900-1350)" | "long (>1350)";
  opening: string;
  uniqueClicks: number;
  totalClicks: number;
  impressions: number | null;
  reactions: number | null;
  comments: number | null;
  reposts: number | null;
  compositeScore: number;
  signalKind: "post_metrics" | "post_metrics+clicks" | "legacy_clicks";
}

function hasRecordedPostMetrics(m: PostMetrics | undefined): boolean {
  if (!m) return false;
  return [m.impressions, m.reactions, m.comments, m.reposts, m.members_reached].some(
    (v) => typeof v === "number" && v >= 0,
  );
}

/**
 * Builds the list of measured posts using `post_metrics` (impressions, reactions,
 * comments, reposts) as the primary signal. URL-free posts never populate `click_stats`,
 * so posts without `post_metrics` are included ONLY if that specific post recorded
 * legacy tracked clicks (`uniqueClicks > 0`) — never as fake zero-score observations.
 */
export function buildMeasuredPosts(
  posts: Pick<PublishedPost, "id" | "draft_id" | "pillar_id" | "format" | "content" | "published_at">[],
  latestMetrics: Map<string, PostMetrics>,
  clicksByDraft: Map<string, ClickStats>,
  pillarName: Map<string, string>,
): MeasuredPost[] {
  return posts
    .map((p): MeasuredPost | null => {
      const m = latestMetrics.get(p.id);
      const cs = p.draft_id ? clicksByDraft.get(p.draft_id) : undefined;
      const uniqueClicks = cs?.unique_clicks ?? 0;
      const totalClicks = cs?.total_clicks ?? 0;
      const hasMetrics = hasRecordedPostMetrics(m);

      if (!hasMetrics && uniqueClicks <= 0) return null;

      const bodyOnly = p.content.split(/\n\s*Sources?:/)[0].trim();
      const chars = bodyOnly.length;
      const impressions = m?.impressions ?? null;
      const reactions = m?.reactions ?? null;
      const comments = m?.comments ?? null;
      const reposts = m?.reposts ?? null;

      const weightedInteractions = (reposts ?? 0) * 4 + (comments ?? 0) * 3 + (reactions ?? 0);
      let primaryScore = 0;
      if (hasMetrics) {
        if (impressions && impressions > 0) {
          const engRatePct = (weightedInteractions / impressions) * 100;
          primaryScore = engRatePct * 12 + Math.log1p(weightedInteractions) * 8 + Math.log1p(impressions) * 1.5;
        } else {
          primaryScore = weightedInteractions * 2;
        }
      }
      const clickBonus = uniqueClicks * 1.5;
      const compositeScore = Math.round((primaryScore + clickBonus) * 100) / 100;

      return {
        id: p.id,
        publishedAt: p.published_at.slice(0, 10),
        pillar: p.pillar_id ? pillarName.get(p.pillar_id) ?? "Unassigned" : "Unassigned",
        format: p.format ?? "unknown",
        chars,
        lengthBucket: chars < 900 ? "short (<900)" : chars <= 1350 ? "medium (900-1350)" : "long (>1350)",
        opening: truncate(bodyOnly.split("\n").find((l) => l.trim()) ?? "", 200),
        uniqueClicks,
        totalClicks,
        impressions,
        reactions,
        comments,
        reposts,
        compositeScore,
        signalKind: hasMetrics && uniqueClicks > 0 ? "post_metrics+clicks" : hasMetrics ? "post_metrics" : "legacy_clicks",
      };
    })
    .filter((x): x is MeasuredPost => x !== null)
    .sort((a, b) => b.compositeScore - a.compositeScore);
}

/**
 * Builds the `style_profiles` DB update payload.
 * When `measuredPostCount === 0` (or `< 3`), NEVER rewrites `voice_description`,
 * `max_length`, or `preferred_formats` — preventing the learner from overwriting
 * the author's voice when no measured post performance exists.
 */
export function buildStyleLearningPatch(opts: {
  style: StyleProfile;
  suggestions: SuggestedAvoidPhrase[];
  rules: LearnedRule[];
  measuredPostCount: number;
  llmEvolution?: z.infer<typeof evolutionSchema> | null;
}): Partial<StyleProfile> {
  const patch: Partial<StyleProfile> = {
    suggested_avoid_phrases: opts.suggestions,
    learned_rules: opts.rules,
    version: opts.style.version + 1,
  };

  if (opts.measuredPostCount >= 3 && opts.llmEvolution) {
    if (opts.llmEvolution.voice_refinement) {
      patch.voice_description = opts.llmEvolution.voice_refinement.replace(/[—–]/g, ",");
    }
    if (opts.llmEvolution.preferred_formats?.length) {
      patch.preferred_formats = opts.llmEvolution.preferred_formats as PostFormat[];
    }
    if (opts.llmEvolution.recommended_max_length) {
      patch.max_length = opts.llmEvolution.recommended_max_length;
    }
  }

  return patch;
}

function summarizeGroup(items: MeasuredPost[], keyFn: (p: MeasuredPost) => string): string {
  const groups = new Map<string, MeasuredPost[]>();
  for (const it of items) {
    const k = keyFn(it);
    groups.set(k, [...(groups.get(k) ?? []), it]);
  }
  return [...groups.entries()]
    .map(([k, arr]) => {
      const n = arr.length;
      const avg = (fn: (x: MeasuredPost) => number) => Math.round((arr.reduce((a, b) => a + fn(b), 0) / n) * 100) / 100;
      const withImpr = arr.filter((x) => x.impressions && x.impressions > 0);
      const imprPart = withImpr.length
        ? `avg ${Math.round(withImpr.reduce((a, b) => a + (b.impressions ?? 0), 0) / withImpr.length)} impr, `
        : "";
      return `- ${k} (n=${n}): ${imprPart}avg ${avg((x) => x.reactions ?? 0)} reactions, avg ${avg((x) => x.comments ?? 0)} comments, avg ${avg((x) => x.reposts ?? 0)} reposts, composite score ${avg((x) => x.compositeScore)}`;
    })
    .join("\n");
}

/**
 * Weekly Sunday learning & prompt-evolution job:
 * Evaluates ALL-TIME published posts using automatic first-party link-click tracking
 * (plus LinkedIn impressions/likes/reposts whenever present) and historical user edits,
 * then auto-updates `learned_rules`, `voice_description`, `preferred_formats`, and `max_length`.
 */
export async function learnFromEdits(ctx: PipelineCtx) {
  const run = await RunLogger.start(ctx, "learn");
  const style = await loadStyle(ctx);
  const pillars = await loadPillars(ctx, false);
  const pillarName = new Map(pillars.map((p) => [p.id, p.name]));

  const [{ data: events }, { data: posts }, { data: metrics }, { data: drafts }] = await Promise.all([
    ctx.db
      .from("feedback_events")
      .select("draft_id, details, created_at")
      .eq("user_id", ctx.userId)
      .eq("kind", "draft_approved")
      .order("created_at", { ascending: false })
      .limit(200),
    ctx.db
      .from("published_posts")
      .select("id, draft_id, pillar_id, format, content, published_at")
      .eq("user_id", ctx.userId)
      .order("published_at", { ascending: false })
      .limit(2000),
    ctx.db
      .from("post_metrics")
      .select("*")
      .eq("user_id", ctx.userId)
      .order("captured_at", { ascending: false })
      .limit(5000),
    ctx.db
      .from("drafts")
      .select("id, generation_meta")
      .eq("user_id", ctx.userId)
      .eq("status", "published")
      .limit(2000),
  ]);

  const edited = (events ?? []).filter((e) => (e.details as { diff?: EditDiff })?.diff?.changed);
  const diffs = edited.map((e) => (e.details as { diff: EditDiff }).diff);
  const suggestions: SuggestedAvoidPhrase[] = aggregateRemovedPhrases(diffs, style.avoid_phrases);

  const latestMetrics = new Map<string, PostMetrics>();
  for (const m of (metrics ?? []) as PostMetrics[]) {
    if (!latestMetrics.has(m.published_post_id)) latestMetrics.set(m.published_post_id, m);
  }

  const clicksByDraft = new Map<string, ClickStats>();
  for (const d of drafts ?? []) {
    const cs = ((d.generation_meta as Record<string, unknown> | null)?.click_stats as ClickStats | undefined);
    if (cs) clicksByDraft.set(d.id as string, cs);
  }

  const measuredPosts = buildMeasuredPosts(
    (posts ?? []) as PublishedPost[],
    latestMetrics,
    clicksByDraft,
    pillarName,
  );

  const pairs = edited
    .slice(0, 12)
    .map((e) => {
      const d = e.details as { generated?: string; approved?: string };
      return { generated: d.generated ?? "", approved: d.approved ?? "" };
    })
    .filter((p) => p.generated && p.approved);

  let rules: LearnedRule[] = style.learned_rules;
  let llmEvolution: z.infer<typeof evolutionSchema> | null = null;
  let summary = "";

  if (pairs.length >= 2 || measuredPosts.length >= 2) {
    try {
      const editsSection = pairs.length
        ? pairs
            .map((p, i) => `=== EDIT ${i + 1} ===\nGENERATED:\n${truncate(p.generated, 1600)}\n\nAPPROVED:\n${truncate(p.approved, 1600)}`)
            .join("\n\n")
        : "(fewer than 2 manual edits recorded)";

      let analyticsSection = "(no measured post metrics yet — do NOT propose voice_refinement, preferred_formats, or recommended_max_length)";
      if (measuredPosts.length >= 2) {
        const top = measuredPosts.slice(0, 12);
        const bottom = measuredPosts.length > 4 ? measuredPosts.slice(-Math.min(8, Math.floor(measuredPosts.length / 2))) : [];
        const fmtPost = (p: MeasuredPost, i: number) => {
          const impr = p.impressions !== null ? `${p.impressions} impr, ` : "";
          const clicks = p.uniqueClicks > 0 ? `, ${p.uniqueClicks} legacy clicks` : "";
          return `${i + 1}. [${p.publishedAt} | ${p.pillar} | ${p.format} | ${p.chars} chars] ${impr}${p.reactions ?? 0} reactions, ${p.comments ?? 0} comments, ${p.reposts ?? 0} reposts${clicks} | score=${p.compositeScore}\n   Opening: "${p.opening}"`;
        };

        analyticsSection = [
          `ALL-TIME MEASURED POSTS: ${measuredPosts.length} (out of ${(posts ?? []).length} total published posts)`,
          `BY CONTENT PILLAR (all-time):\n${summarizeGroup(measuredPosts, (p) => p.pillar)}`,
          `BY POST FORMAT (all-time):\n${summarizeGroup(measuredPosts, (p) => p.format)}`,
          `BY BODY LENGTH BUCKET (all-time):\n${summarizeGroup(measuredPosts, (p) => p.lengthBucket)}`,
          `TOP PERFORMING POSTS OF ALL TIME:\n${top.map(fmtPost).join("\n")}`,
          bottom.length ? `LOWEST PERFORMING POSTS OF ALL TIME:\n${bottom.map(fmtPost).join("\n")}` : "",
        ]
          .filter(Boolean)
          .join("\n\n");
      }

      const user = `CURRENT VOICE DESCRIPTION\n${style.voice_description}\n\nCURRENT PREFERRED FORMATS: ${style.preferred_formats.join(", ")}\nCURRENT TARGET MAX LENGTH: ${style.max_length}\n\nCURRENT LEARNED RULES\n${style.learned_rules.filter((r) => r.active).map((r) => `- ${r.rule} (evidence ${r.evidence_count})`).join("\n") || "(none)"}\n\nALL-TIME POST PERFORMANCE DATA\n${analyticsSection}\n\nHISTORICAL AUTHOR EDITS\n${editsSection}`;

      const { data } = await ctx.llm().completeJson(
        { system: LEARN_SYSTEM, messages: [{ role: "user", content: user }], temperature: 0.2, maxTokens: 2000 },
        evolutionSchema,
      );
      llmEvolution = data;
      const now = new Date().toISOString();
      const disabled = new Set(style.learned_rules.filter((r) => !r.active).map((r) => r.rule.toLowerCase()));
      rules = [
        ...data.rules
          .filter((r) => !disabled.has(r.rule.toLowerCase()))
          .map((r) => ({ rule: r.rule.replace(/[—–]/g, ","), evidence_count: r.evidence_count, created_at: now, active: true })),
        ...style.learned_rules.filter((r) => !r.active),
      ];
      summary = data.what_is_working_summary;
    } catch (e) {
      run.error(e, "All-time prompt evolution");
    }
  }

  const update = buildStyleLearningPatch({
    style,
    suggestions,
    rules,
    measuredPostCount: measuredPosts.length,
    llmEvolution,
  });
  const effectiveFormats = update.preferred_formats ?? style.preferred_formats;
  const effectiveMaxLength = update.max_length ?? style.max_length;

  await ctx.db.from("style_profiles").update(update).eq("user_id", ctx.userId);
  await ctx.db.from("feedback_events").insert({
    user_id: ctx.userId,
    kind: "rules_learned",
    reason: summary || null,
    details: {
      rules: rules.filter((r) => r.active).length,
      suggestions: suggestions.length,
      edits_considered: edited.length,
      all_time_published_posts: (posts ?? []).length,
      all_time_measured_posts: measuredPosts.length,
      voice_rewritten: Boolean(update.voice_description),
      max_length_rewritten: Boolean(update.max_length),
      preferred_formats: effectiveFormats,
      max_length: effectiveMaxLength,
      summary,
    },
  });
  return run.finish({
    allTimePublishedPosts: (posts ?? []).length,
    allTimeMeasuredPosts: measuredPosts.length,
    editsConsidered: edited.length,
    activeRules: rules.filter((r) => r.active).length,
    voiceRewritten: Boolean(update.voice_description),
    maxLengthRewritten: Boolean(update.max_length),
    preferredFormats: effectiveFormats,
    targetMaxLength: effectiveMaxLength,
    summary: summary || "No measured post metrics yet — enter impressions, reactions, comments, and reposts on Analytics to unlock performance learning.",
  });
}
