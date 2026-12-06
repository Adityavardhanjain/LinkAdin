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
  recommended_max_length: z.number().int().min(850).max(1700).optional(),
  voice_refinement: z.string().min(40).max(1200).optional(),
  what_is_working_summary: z.string().max(1000).default(""),
});

const LEARN_SYSTEM = `You are the editorial performance strategist and prompt optimizer for a technical LinkedIn publishing engine.
You analyze ALL-TIME historical post performance across every published post (not just last week) alongside the author's historical edits, and you auto-update the writing engine's prompt rules, voice description, preferred formats, and target length.

Performance signals provided per post:
- First-party automatic human reader clicks ("unique_clicks", "total_clicks") on the post's tracked source links — a high-intent signal that readers stopped scrolling, read the post, and clicked through.
- Optional LinkedIn impression/reaction/comment/repost metrics when available.

Optimization objective:
- Maximize genuine reader engagement, **Reposts**, **Likes**, and **Source Link Clicks** while strictly preserving **technical legitimacy, factual accuracy, and human warmth**.
- NEVER recommend fake controversy, cringe engagement bait ("Agree?", "Let that sink in"), corporate clichés, fabricated personal claims, or em dashes (—).
- Look closely at ALL-TIME patterns: which openings, hooks, lengths, pillars, and formats earn the strongest engagement vs. which ones underperform.
- Produce:
  1. "rules": up to 12 crisp, imperative writing prompt rules (≤ 25 words each) backed by cumulative all-time data or edits. Drop old rules contradicted by overall data.
  2. "preferred_formats": order post formats so the highest-performing format across all-time analytics comes first (keep "project_update" out of #1 unless personal projects dominate).
  3. "recommended_max_length": target body character count (850–1700) matching the best-performing length bucket across all-time posts.
  4. "voice_refinement": an updated, cohesive voice_description (2–4 sentences) incorporating what resonates best across all-time data while staying warm, conversational, clear to non-specialists, rigorous, and free of em dashes. Only provide if >= 3 measured posts exist.
  5. "what_is_working_summary": 2–3 sentences summarizing what is working across all-time posts and what you adjusted in the prompt.

Return ONLY valid JSON matching:
{"rules":[{"rule","evidence_count"}],"preferred_formats":[...],"recommended_max_length":1250,"voice_refinement":"...","what_is_working_summary":"..."}`;

interface MeasuredPost {
  publishedAt: string;
  pillar: string;
  format: string;
  chars: number;
  lengthBucket: "short (<950)" | "medium (950-1350)" | "long (>1350)";
  opening: string;
  uniqueClicks: number;
  totalClicks: number;
  impressions: number | null;
  reactions: number | null;
  comments: number | null;
  reposts: number | null;
  compositeScore: number;
  signalKind: "linkedin+clicks" | "tracked_clicks";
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
        ? `, avg ${Math.round(withImpr.reduce((a, b) => a + (b.impressions ?? 0), 0) / withImpr.length)} impr`
        : "";
      return `- ${k} (n=${n}): avg ${avg((x) => x.uniqueClicks)} unique clicks (${avg((x) => x.totalClicks)} total)${imprPart}, composite score ${avg((x) => x.compositeScore)}`;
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

  // Only evaluate posts at least 24 hours old (unless they already have engagement) so brand-new posts aren't penalized.
  const minAgeCutoff = Date.now() - 24 * 3_600_000;
  const anyTrackedClicksExist = [...clicksByDraft.values()].some((c) => (c.total_clicks ?? 0) > 0);

  const measuredPosts: MeasuredPost[] = ((posts ?? []) as PublishedPost[])
    .map((p): MeasuredPost | null => {
      const m = latestMetrics.get(p.id);
      const cs = p.draft_id ? clicksByDraft.get(p.draft_id) : undefined;
      const uniqueClicks = cs?.unique_clicks ?? 0;
      const totalClicks = cs?.total_clicks ?? 0;
      const hasLi = !!(m && m.impressions && m.impressions > 0);
      const mature = new Date(p.published_at).getTime() <= minAgeCutoff;

      // Include post if it has LinkedIn metrics, OR if automatic click tracking has live signal and the post is >=24h old (or already has clicks).
      if (!hasLi && !(uniqueClicks > 0 || (anyTrackedClicksExist && mature))) return null;

      const bodyOnly = p.content.split(/\n\s*Sources?:/)[0].trim();
      const chars = bodyOnly.length;
      const reactions = m?.reactions ?? null;
      const comments = m?.comments ?? null;
      const reposts = m?.reposts ?? null;

      // Composite score blends reposts/likes engagement rate (when present) with automatic unique reader clicks.
      const liScore =
        hasLi && m?.impressions
          ? (((reposts ?? 0) * 3 + (comments ?? 0) * 2 + (reactions ?? 0)) / m.impressions) * 100
          : 0;
      const clickScore = uniqueClicks * 2.5 + Math.min(totalClicks, uniqueClicks * 2) * 0.5;
      const compositeScore = Math.round((hasLi ? liScore * 10 + clickScore : clickScore) * 100) / 100;

      return {
        publishedAt: p.published_at.slice(0, 10),
        pillar: p.pillar_id ? pillarName.get(p.pillar_id) ?? "Unassigned" : "Unassigned",
        format: p.format ?? "unknown",
        chars,
        lengthBucket: chars < 950 ? "short (<950)" : chars <= 1350 ? "medium (950-1350)" : "long (>1350)",
        opening: truncate(bodyOnly.split("\n").find((l) => l.trim()) ?? "", 200),
        uniqueClicks,
        totalClicks,
        impressions: m?.impressions ?? null,
        reactions,
        comments,
        reposts,
        compositeScore,
        signalKind: hasLi ? "linkedin+clicks" : "tracked_clicks",
      };
    })
    .filter((x): x is MeasuredPost => x !== null)
    .sort((a, b) => b.compositeScore - a.compositeScore);

  const pairs = edited
    .slice(0, 12)
    .map((e) => {
      const d = e.details as { generated?: string; approved?: string };
      return { generated: d.generated ?? "", approved: d.approved ?? "" };
    })
    .filter((p) => p.generated && p.approved);

  let rules: LearnedRule[] = style.learned_rules;
  let updatedVoice = style.voice_description;
  let updatedFormats = style.preferred_formats;
  let updatedMaxLength = style.max_length;
  let summary = "";

  if (pairs.length >= 2 || measuredPosts.length >= 2) {
    try {
      const editsSection = pairs.length
        ? pairs
            .map((p, i) => `=== EDIT ${i + 1} ===\nGENERATED:\n${truncate(p.generated, 1600)}\n\nAPPROVED:\n${truncate(p.approved, 1600)}`)
            .join("\n\n")
        : "(fewer than 2 manual edits recorded)";

      let analyticsSection = "(fewer than 2 measured posts so far)";
      if (measuredPosts.length >= 2) {
        const top = measuredPosts.slice(0, 12);
        const bottom = measuredPosts.length > 4 ? measuredPosts.slice(-Math.min(8, Math.floor(measuredPosts.length / 2))) : [];
        const fmtPost = (p: MeasuredPost, i: number) => {
          const li = p.impressions ? `, ${p.impressions} impr, ${p.reactions ?? 0} likes, ${p.reposts ?? 0} reposts, ${p.comments ?? 0} comm` : "";
          return `${i + 1}. [${p.publishedAt} | ${p.pillar} | ${p.format} | ${p.chars} chars] ${p.uniqueClicks} unique reader clicks (${p.totalClicks} total)${li} | score=${p.compositeScore}\n   Hook: "${p.opening}"`;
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
      const now = new Date().toISOString();
      const disabled = new Set(style.learned_rules.filter((r) => !r.active).map((r) => r.rule.toLowerCase()));
      rules = [
        ...data.rules
          .filter((r) => !disabled.has(r.rule.toLowerCase()))
          .map((r) => ({ rule: r.rule.replace(/[—–]/g, ","), evidence_count: r.evidence_count, created_at: now, active: true })),
        ...style.learned_rules.filter((r) => !r.active),
      ];

      if (measuredPosts.length >= 3) {
        if (data.voice_refinement) updatedVoice = data.voice_refinement.replace(/[—–]/g, ",");
        if (data.preferred_formats?.length) updatedFormats = data.preferred_formats as PostFormat[];
        if (data.recommended_max_length) updatedMaxLength = data.recommended_max_length;
      }
      summary = data.what_is_working_summary;
    } catch (e) {
      run.error(e, "All-time prompt evolution");
    }
  }

  const update: Partial<StyleProfile> = {
    suggested_avoid_phrases: suggestions,
    learned_rules: rules,
    voice_description: updatedVoice,
    preferred_formats: updatedFormats,
    max_length: updatedMaxLength,
    version: style.version + 1,
  };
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
      preferred_formats: updatedFormats,
      max_length: updatedMaxLength,
      summary,
    },
  });
  return run.finish({
    allTimePublishedPosts: (posts ?? []).length,
    allTimeMeasuredPosts: measuredPosts.length,
    editsConsidered: edited.length,
    activeRules: rules.filter((r) => r.active).length,
    preferredFormats: updatedFormats,
    targetMaxLength: updatedMaxLength,
    summary: summary || "Waiting for tracked clicks or metrics on published posts to evolve prompts.",
  });
}
