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
 * Pulls real post analytics from LinkedIn — ONLY if the app has been granted
 * r_member_postAnalytics and LINKEDIN_ENABLE_POST_ANALYTICS=true. Otherwise it
 * records nothing (metrics stay "unavailable"; never zero-filled or estimated).
 */
export async function runAnalyticsSync(ctx: PipelineCtx) {
  const run = await RunLogger.start(ctx, "analytics");
  let cfg;
  try {
    cfg = getLinkedInConfig();
  } catch (e) {
    return run.finish({ skipped: true, reason: (e as Error).message });
  }
  if (!cfg.analyticsEnabled) return run.finish({ skipped: true, reason: "LINKEDIN_ENABLE_POST_ANALYTICS is not enabled" });
  const access = await getValidAccessToken(ctx.userId);
  if (!access.ok) return run.finish({ skipped: true, reason: access.reason });
  if (!access.scopes.includes("r_member_postAnalytics")) return run.finish({ skipped: true, reason: "Token lacks r_member_postAnalytics" });

  const admin = createAdminClient();
  const { data: posts } = await admin
    .from("published_posts")
    .select("id, linkedin_post_urn")
    .eq("user_id", ctx.userId)
    .not("linkedin_post_urn", "is", null)
    .gte("published_at", new Date(Date.now() - 60 * 86_400_000).toISOString())
    .limit(30);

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
