"use server";

import { userPipelineCtx } from "@/lib/auth";
import { act, str, type ActionResult } from "@/server/action-util";

const METRIC_FIELDS = ["impressions", "members_reached", "reactions", "comments", "reposts", "profile_views"] as const;

/** Manually entered metrics are stored with data_source = 'manual' and labelled as such everywhere. */
export async function addManualMetricsAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return act(async () => {
    const ctx = await userPipelineCtx();
    const postId = str(fd, "publishedPostId");
    const { data: post } = await ctx.db.from("published_posts").select("id").eq("id", postId).eq("user_id", ctx.userId).maybeSingle();
    if (!post) throw new Error("Post not found");
    const row: Record<string, unknown> = { user_id: ctx.userId, published_post_id: postId, data_source: "manual", notes: str(fd, "notes") || null };
    let any = false;
    for (const f of METRIC_FIELDS) {
      const raw = str(fd, f);
      if (raw === "") {
        row[f] = null; // unknown stays unknown
        continue;
      }
      const n = Number(raw.replace(/[, _]/g, ""));
      if (!Number.isInteger(n) || n < 0) throw new Error(`${f.replace("_", " ")} must be a whole number ≥ 0`);
      row[f] = n;
      any = true;
    }
    if (!any) throw new Error("Enter at least one metric.");
    const { error } = await ctx.db.from("post_metrics").insert(row);
    if (error) throw new Error(error.message);
    return "Metrics recorded (manual entry).";
  }, ["/analytics", "/"]);
}
