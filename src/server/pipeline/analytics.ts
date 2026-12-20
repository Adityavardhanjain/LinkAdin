import "server-only";
import { getLinkedInConfig } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/server";
import type { PostMetrics } from "@/lib/types";
import type { ClickStats } from "@/server/services/publishing/click-tracker";
import { getPostMetric, type AnalyticsMetric } from "@/server/services/publishing/linkedin-client";
import { fetchLinkedInPublicMetrics } from "@/server/services/publishing/public-metrics";
import { getValidAccessToken } from "@/server/services/publishing/tokens";
import { RunLogger, type PipelineCtx } from "./context";

const METRICS: { metric: AnalyticsMetric; column: string }[] = [
  { metric: "IMPRESSION", column: "impressions" },
  { metric: "MEMBERS_REACHED", column: "members_reached" },
  { metric: "REACTION", column: "reactions" },
  { metric: "COMMENT", column: "comments" },
  { metric: "RESHARE", column: "reposts" },
  { metric: "PROFILE_VIEW_FROM_CONTENT", column: "profile_views" },
];

/**
 * Daily analytics job:
 * 1. Always aggregates automatic first-party source-link clicks (`unique_clicks` & `total_clicks`)
 *    captured by `/go/[draftId]/[idx]` — zero LinkedIn API permissions required.
 * 2. Pulls full LinkedIn API post metrics if token has `r_member_postAnalytics`.
 * 3. For posts not synced via API, fetches unauthenticated public Schema.org JSON-LD
 *    (`reactions`, `comments`, optional `reposts` / `authorFollowers`) from `post_url`,
 *    preserving any previously recorded impressions/reposts from `.xlsx` or API imports.
 */
export async function runAnalyticsSync(ctx: PipelineCtx) {
  const run = await RunLogger.start(ctx, "analytics");
  const admin = createAdminClient();

  const { data: posts } = await admin
    .from("published_posts")
    .select("id, draft_id, linkedin_post_urn, post_url, published_at")
    .eq("user_id", ctx.userId)
    .order("published_at", { ascending: false })
    .limit(500);

  const { data: existingMetrics } = await admin
    .from("post_metrics")
    .select("*")
    .eq("user_id", ctx.userId)
    .order("captured_at", { ascending: false })
    .limit(2000);

  const latestByPost = new Map<string, PostMetrics>();
  for (const m of (existingMetrics ?? []) as PostMetrics[]) {
    if (!latestByPost.has(m.published_post_id)) latestByPost.set(m.published_post_id, m);
  }

  const draftIds = (posts ?? []).map((p) => p.draft_id as string | null).filter((id): id is string => !!id);
  const { data: drafts } = draftIds.length
    ? await admin.from("drafts").select("id, generation_meta").in("id", draftIds)
    : { data: [] };

  let totalClicks = 0;
  let uniqueReaders = 0;
  let postsWithClicks = 0;
  for (const d of drafts ?? []) {
    const cs = ((d.generation_meta as Record<string, unknown> | null)?.click_stats as Partial<ClickStats> | undefined);
    const tc = cs?.total_clicks ?? 0;
    const uc = cs?.unique_clicks ?? 0;
    totalClicks += tc;
    uniqueReaders += uc;
    if (tc > 0) postsWithClicks++;
  }

  // Optional: also sync LinkedIn API post analytics if token has r_member_postAnalytics.
  let apiSynced = 0;
  const apiSyncedPostIds = new Set<string>();
  try {
    const cfg = getLinkedInConfig();
    const access = await getValidAccessToken(ctx.userId);
    if (access.ok && (access.scopes.includes("r_member_postAnalytics") || cfg.analyticsEnabled)) {
      for (const p of (posts ?? []).filter((x) => x.linkedin_post_urn).slice(0, 100)) {
        const row: Record<string, unknown> = { user_id: ctx.userId, published_post_id: p.id, data_source: "linkedin_api" };
        let any = false;
        for (const m of METRICS) {
          try {
            const v = await getPostMetric({ accessToken: access.accessToken, apiVersion: cfg.apiVersion, postUrn: p.linkedin_post_urn as string, metric: m.metric });
            row[m.column] = v;
            if (v !== null) any = true;
          } catch (e) {
            run.error(e, `${m.metric} for ${p.linkedin_post_urn}`);
            row[m.column] = null;
          }
        }
        if (any) {
          await admin.from("post_metrics").insert(row);
          apiSyncedPostIds.add(p.id as string);
          apiSynced++;
        }
      }
    }
  } catch {
    // LinkedIn API analytics not configured; public metadata + click tracking remain active.
  }

  // Step 3: Unauthenticated public Schema.org JSON-LD sync (reactions/comments on own public post URLs).
  let publicMetaChecked = 0;
  let publicMetaSynced = 0;
  const publicCandidates = (posts ?? [])
    .filter((p) => typeof p.post_url === "string" && p.post_url && !apiSyncedPostIds.has(p.id as string))
    .slice(0, 30);

  for (let i = 0; i < publicCandidates.length; i++) {
    const p = publicCandidates[i];
    if (i > 0) await new Promise((r) => setTimeout(r, 200));
    publicMetaChecked++;
    const pub = await fetchLinkedInPublicMetrics(p.post_url as string);
    if (!pub) continue;

    const prev = latestByPost.get(p.id as string);
    const unchanged =
      !!prev &&
      prev.reactions === pub.reactions &&
      prev.comments === pub.comments &&
      (pub.reposts === null || prev.reposts === pub.reposts);
    if (unchanged) continue;

    const engMatch = prev?.notes?.match(/\bengagements=(\d+)\b/);
    const noteParts = ["auto_public_meta"];
    if (engMatch) noteParts.push(`engagements=${engMatch[1]}`);
    if (pub.authorFollowers !== null) noteParts.push(`followers=${pub.authorFollowers}`);

    const { error } = await admin.from("post_metrics").insert({
      user_id: ctx.userId,
      published_post_id: p.id,
      impressions: prev?.impressions ?? null,
      members_reached: prev?.members_reached ?? null,
      reactions: pub.reactions,
      comments: pub.comments,
      reposts: pub.reposts ?? prev?.reposts ?? null,
      profile_views: prev?.profile_views ?? null,
      // Store as 'manual' to satisfy the DB check constraint while tagging notes with auto_public_meta.
      data_source: "manual",
      notes: noteParts.join("; "),
    });
    if (error) {
      run.error(error, `public_meta insert for ${p.id}`);
      continue;
    }
    publicMetaSynced++;
  }

  return run.finish({
    publishedPosts: (posts ?? []).length,
    postsWithClicks,
    totalClicks,
    uniqueReaders,
    linkedinApiSynced: apiSynced,
    publicMetaChecked,
    publicMetaSynced,
  });
}
