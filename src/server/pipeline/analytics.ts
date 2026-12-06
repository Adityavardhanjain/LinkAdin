import "server-only";
import { getLinkedInConfig } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/server";
import type { ClickStats } from "@/server/services/publishing/click-tracker";
import { getPostMetric, type AnalyticsMetric } from "@/server/services/publishing/linkedin-client";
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
 * 2. Additionally pulls LinkedIn API post metrics if `r_member_postAnalytics` is ever granted.
 */
export async function runAnalyticsSync(ctx: PipelineCtx) {
  const run = await RunLogger.start(ctx, "analytics");
  const admin = createAdminClient();

  const { data: posts } = await admin
    .from("published_posts")
    .select("id, draft_id, linkedin_post_urn")
    .eq("user_id", ctx.userId)
    .order("published_at", { ascending: false })
    .limit(500);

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
          apiSynced++;
        }
      }
    }
  } catch {
    // LinkedIn API analytics not configured; first-party click tracking remains active.
  }

  return run.finish({
    publishedPosts: (posts ?? []).length,
    postsWithClicks,
    totalClicks,
    uniqueReaders,
    linkedinApiSynced: apiSynced,
  });
}
