import "server-only";
import { getLinkedInConfig } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/server";
import type { PostMetrics } from "@/lib/types";
import { toLittleText } from "@/server/services/publishing/compose";
import { resharePost } from "@/server/services/publishing/linkedin-client";
import { sanitizeRepostCommentary, selectNextRepostCandidate, type RepostCandidate, type RepostRecord } from "@/server/services/publishing/repost";
import { getValidAccessToken } from "@/server/services/publishing/tokens";
import { loadPreferences, RunLogger, type PipelineCtx } from "./context";

async function buildRepostCommentary(ctx: PipelineCtx, originalContent: string): Promise<string> {
  const bodyOnly = originalContent.split(/\n\s*#/)[0].trim().slice(0, 1200);
  try {
    const { text } = await ctx.llm().complete({
      system:
        "Write ONE short, natural, spoken-English sentence (max 150 characters) introducing a repost of the author's earlier LinkedIn technical post. Highlight why the core trade-off or takeaway still matters today. No URLs, no hashtags, no em dashes, no quotes, no fabricated experience, no engagement bait.",
      messages: [{ role: "user", content: `ORIGINAL POST:\n${bodyOnly}\n\nWrite one concise reshare intro sentence:` }],
      temperature: 0.4,
      maxTokens: 80,
    });
    return sanitizeRepostCommentary(text);
  } catch {
    return "Worth revisiting this breakdown.";
  }
}

/**
 * Automated native LinkedIn reshare of an older published post.
 * Paired with the daily 08:45 IST fresh post (and called twice daily at 13:30 IST & 18:30 IST)
 * to deliver 3 posts/day while compounding visibility on older posts.
 */
export async function runRepostOlder(ctx: PipelineCtx) {
  const run = await RunLogger.start(ctx, "publish");
  const admin = createAdminClient();
  const prefs = await loadPreferences(ctx);

  const [{ data: posts }, { data: metrics }] = await Promise.all([
    admin
      .from("published_posts")
      .select("id, draft_id, linkedin_post_urn, content, published_at")
      .eq("user_id", ctx.userId)
      .not("linkedin_post_urn", "is", null)
      .order("published_at", { ascending: false })
      .limit(100),
    admin
      .from("post_metrics")
      .select("*")
      .eq("user_id", ctx.userId)
      .order("captured_at", { ascending: false })
      .limit(1000),
  ]);

  const draftIds = (posts ?? []).map((p) => p.draft_id as string | null).filter((id): id is string => !!id);
  const { data: drafts } = draftIds.length
    ? await admin.from("drafts").select("id, generation_meta").in("id", draftIds)
    : { data: [] };

  const metaByDraft = new Map<string, Record<string, unknown>>();
  for (const d of drafts ?? []) {
    metaByDraft.set(d.id as string, ((d.generation_meta as Record<string, unknown> | null) ?? {}));
  }

  const latestMetrics = new Map<string, PostMetrics>();
  for (const m of (metrics ?? []) as PostMetrics[]) {
    if (!latestMetrics.has(m.published_post_id)) latestMetrics.set(m.published_post_id, m);
  }

  const candidates: RepostCandidate[] = (posts ?? []).map((p) => {
    const m = latestMetrics.get(p.id as string);
    const gm = p.draft_id ? metaByDraft.get(p.draft_id as string) : undefined;
    const history = Array.isArray(gm?.repost_history) ? (gm.repost_history as RepostRecord[]) : [];
    return {
      publishedPostId: p.id as string,
      draftId: (p.draft_id as string | null) ?? null,
      linkedinPostUrn: p.linkedin_post_urn as string,
      content: (p.content as string) ?? "",
      publishedAt: p.published_at as string,
      reactions: m?.reactions ?? 0,
      comments: m?.comments ?? 0,
      reposts: m?.reposts ?? 0,
      repostHistory: history,
    };
  });

  const now = new Date();
  const selection = selectNextRepostCandidate(candidates, {
    now,
    timeZone: prefs.timezone,
    maxRepostsPerDay: 2,
    minAgeHours: 24,
    cooldownDays: 5,
  });

  if (!selection.candidate) {
    return run.finish({
      mode: "repost",
      reposted: 0,
      repostsToday: selection.repostsToday,
      skippedReason: selection.reason ?? "No eligible candidate",
    });
  }

  const access = await getValidAccessToken(ctx.userId);
  if (!access.ok) {
    run.error(new Error(access.reason), "LinkedIn access");
    return run.finish({ mode: "repost", reposted: 0, error: access.reason });
  }

  const cfg = getLinkedInConfig();
  const commentary = await buildRepostCommentary(ctx, selection.candidate.content);
  const { commentary: littleCommentary } = toLittleText(commentary, []);

  const outcome = await resharePost({
    accessToken: access.accessToken,
    apiVersion: cfg.apiVersion,
    authorUrn: access.memberUrn,
    parentUrn: selection.candidate.linkedinPostUrn,
    commentary: littleCommentary,
  });

  if (outcome.kind !== "success") {
    run.error(new Error(outcome.error), `Reshare ${selection.candidate.linkedinPostUrn}`);
    if (selection.candidate.draftId) {
      await admin.from("publish_attempts").insert({
        user_id: ctx.userId,
        schedule_id: null,
        draft_id: selection.candidate.draftId,
        outcome: outcome.kind === "retryable" ? "retryable_error" : outcome.kind === "ambiguous" ? "ambiguous" : "permanent_error",
        http_status: outcome.status,
        error: `repost: ${outcome.error}`,
        linkedin_post_urn: null,
      });
    }
    return run.finish({
      mode: "repost",
      reposted: 0,
      parentUrn: selection.candidate.linkedinPostUrn,
      error: outcome.error,
    });
  }

  const nowIso = now.toISOString();
  if (selection.candidate.draftId) {
    const prevMeta = metaByDraft.get(selection.candidate.draftId) ?? {};
    const nextHistory: RepostRecord[] = [
      ...selection.candidate.repostHistory,
      { reposted_at: nowIso, repost_urn: outcome.postUrn, commentary },
    ];
    await admin
      .from("drafts")
      .update({ generation_meta: { ...prevMeta, repost_history: nextHistory } })
      .eq("id", selection.candidate.draftId);
    await admin.from("publish_attempts").insert({
      user_id: ctx.userId,
      schedule_id: null,
      draft_id: selection.candidate.draftId,
      outcome: "success",
      http_status: outcome.status,
      error: null,
      linkedin_post_urn: outcome.postUrn,
    });
  }

  return run.finish({
    mode: "repost",
    reposted: 1,
    repostsToday: selection.repostsToday + 1,
    originalPostId: selection.candidate.publishedPostId,
    parentUrn: selection.candidate.linkedinPostUrn,
    repostUrn: outcome.postUrn,
    commentary,
  });
}
