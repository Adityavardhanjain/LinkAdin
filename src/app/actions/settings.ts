"use server";

import { userPipelineCtx } from "@/lib/auth";
import type { ScoringWeights } from "@/lib/types";
import { act, num, str, type ActionResult } from "@/server/action-util";
import { DIMENSIONS, normalizeWeights } from "@/server/services/scoring";
import { deleteConnection } from "@/server/services/publishing/tokens";

export async function updateScoringAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return act(async () => {
    const ctx = await userPipelineCtx();
    const raw: Partial<ScoringWeights> = {};
    for (const d of DIMENSIONS) raw[d.key] = Math.max(0, num(fd, `w_${d.key}`, 0));
    const weights = normalizeWeights(raw);
    const threshold = Math.round(num(fd, "eligibility_threshold", 80));
    const shortlist = Math.round(num(fd, "shortlist_threshold", 65));
    const minRq = Math.round(num(fd, "min_research_quality", 60));
    if (threshold < 50) throw new Error("An eligibility threshold below 50 defeats the purpose of the quality bar.");
    if (shortlist > threshold) throw new Error("Shortlist threshold should not exceed the eligibility threshold.");
    if (minRq < 40) throw new Error("Minimum research quality below 40 is not allowed.");
    const { error } = await ctx.db
      .from("user_preferences")
      .update({ scoring_weights: weights, eligibility_threshold: threshold, shortlist_threshold: shortlist, min_research_quality: minRq })
      .eq("user_id", ctx.userId);
    if (error) throw new Error(error.message);
    return "Scoring updated. Weights were normalised to sum to 100%.";
  }, ["/settings", "/research"]);
}

export async function updateCadenceAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return act(async () => {
    const ctx = await userPipelineCtx();
    const tz = str(fd, "timezone");
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: tz });
    } catch {
      throw new Error("Unknown timezone (use an IANA name like Asia/Kolkata).");
    }
    const clampInt = (k: string, lo: number, hi: number, d: number) => Math.min(hi, Math.max(lo, Math.round(num(fd, k, d))));
    const { error } = await ctx.db
      .from("user_preferences")
      .update({
        timezone: tz,
        max_drafts_per_day: clampInt("max_drafts_per_day", 0, 10, 2),
        target_posts_per_week: clampInt("target_posts_per_week", 0, 14, 2),
        max_pending_drafts: clampInt("max_pending_drafts", 0, 50, 5),
        topic_max_age_days: clampInt("topic_max_age_days", 1, 90, 10),
        default_publish_hour: clampInt("default_publish_hour", 0, 23, 9),
        require_human_approval: str(fd, "require_human_approval") === "on",
      })
      .eq("user_id", ctx.userId);
    if (error) throw new Error(error.message);
    return "Cadence saved.";
  }, ["/settings"]);
}

export async function disconnectLinkedInAction(): Promise<ActionResult> {
  return act(async () => {
    const ctx = await userPipelineCtx();
    await deleteConnection(ctx.userId);
    return "Disconnected. Stored tokens were deleted. You can also revoke the app at linkedin.com → Settings → Data privacy → Permitted services.";
  }, ["/settings"]);
}
