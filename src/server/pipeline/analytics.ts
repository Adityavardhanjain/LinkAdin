import "server-only";
import { getLinkedInConfig } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/server";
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
 * Pulls real lifetime post analytics from LinkedIn across all published posts
 * whenever the connected token has `r_member_postAnalytics` (granted via LinkedIn's
 * Community Management API product). Never fabricates or zero-fills unavailable metrics.
 */
export async function runAnalyticsSync(ctx: PipelineCtx) {
  const run = await RunLogger.start(ctx, "analytics");
  let cfg;
  try {
    cfg = getLinkedInConfig();
  } catch (e) {
    return run.finish({ skipped: true, reason: (e as Error).message });
  }
  const access = await getValidAccessToken(ctx.userId);
  if (!access.ok) return run.finish({ skipped: true, reason: access.reason });

  // Sync automatically whenever the token includes r_member_postAnalytics, or if explicitly enabled to probe.
  if (!access.scopes.includes("r_member_postAnalytics") && !cfg.analyticsEnabled) {
    return run.finish({
      skipped: true,
      reason: "Connected LinkedIn token lacks r_member_postAnalytics (request 'Community Management API' in your LinkedIn Developer App -> Products, then reconnect — or paste your LinkedIn Analytics CSV export on /analytics).",
    });
  }

  const admin = createAdminClient();
  const { data: posts } = await admin
    .from("published_posts")
    .select("id, linkedin_post_urn")
    .eq("user_id", ctx.userId)
    .not("linkedin_post_urn", "is", null)
    .order("published_at", { ascending: false })
    .limit(200);

  let synced = 0;
  for (const p of posts ?? []) {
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
      synced++;
    }
  }
  return run.finish({ posts: (posts ?? []).length, synced });
}
