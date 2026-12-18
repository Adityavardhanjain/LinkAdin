import "server-only";
import { contentHash } from "@/lib/crypto";
import { ymdInTz } from "@/lib/dates";
import { env } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/server";
import type { Draft } from "@/lib/types";
import { findSimilarPublished } from "@/server/services/dedup";
import { composeFinalPost } from "@/server/services/publishing/compose";
import { checkPublishable } from "@/server/services/publishing/publisher";
import { nextOptimalSlot } from "@/server/services/publishing/schedule-slot";
import { getConnectionStatus } from "@/server/services/publishing/tokens";
import { blockingFindings, runRuleChecks } from "@/server/services/verification/rules";
import { computeEditDiff } from "@/server/services/writing/edit-diff";
import { ensureCarouselForDraft } from "./carousel";
import { loadPreferences, loadStyle, maybe, must, type PipelineCtx } from "./context";
import { loadPublishableDraft } from "./publish";

/**
 * Editorial workflow operations: edit, approve, reject, schedule, manual publish.
 * Approval is the ONLY path to publication and is always a human action.
 */

const HARD_RULES = new Set(["length_limit", "unknown_url"]);
const OVERRIDABLE_GATES = new Set(["below_threshold", "mere_summary", "low_factual_support", "unsupported_claims", "duplicate_content", "rule_block", "fabricated_experience", "sensitive_information"]);

async function getDraft(ctx: PipelineCtx, id: string): Promise<Draft> {
  return must(await ctx.db.from("drafts").select("*").eq("id", id).eq("user_id", ctx.userId).single(), "Load draft") as Draft;
}

export async function saveDraftEdit(ctx: PipelineCtx, draftId: string, content: string) {
  const draft = await getDraft(ctx, draftId);
  if (["scheduled", "publishing", "published"].includes(draft.status)) throw new Error("Unschedule this draft before editing it.");
  const trimmed = content.replace(/\r\n/g, "\n").trim();
  if (trimmed.length < 50) throw new Error("Post is too short.");
  if (trimmed === draft.content) return { changed: false };
  const version = draft.version + 1;
  await ctx.db
    .from("drafts")
    .update({
      content: trimmed,
      version,
      // Any edit invalidates a previous approval.
      status: draft.status === "approved" ? "pending_review" : draft.status,
      approved_at: null,
      approved_content_hash: null,
    })
    .eq("id", draftId);
  await ctx.db.from("draft_revisions").insert({
    user_id: ctx.userId,
    draft_id: draftId,
    version,
    content: trimmed,
    origin: "user_edit",
    diff_summary: computeEditDiff(draft.content, trimmed),
  });
  return { changed: true };
}

export async function saveDraftImage(ctx: PipelineCtx, draftId: string, imageUrl: string | null, imageAlt: string | null) {
  await assertEditable(ctx, draftId);
  const draft = await getDraft(ctx, draftId);
  const url = imageUrl?.trim() || null;
  if (url && !/^https?:\/\/\S+$/i.test(url)) throw new Error("Image URL must start with http:// or https://.");
  const alt = imageAlt?.trim().slice(0, 120) || null;
  const generation_meta = { ...(draft.generation_meta ?? {}), image_origin: url ? "manual" : "auto" };
  const { error } = await ctx.db.from("drafts").update({ image_url: url, image_alt: alt, generation_meta }).eq("id", draftId).eq("user_id", ctx.userId);
  if (error) throw new Error(error.message);
}

export async function approveDraft(ctx: PipelineCtx, draftId: string, opts: { acknowledgeQa?: boolean } = {}) {
  const draft = await getDraft(ctx, draftId);
  if (!["pending_review", "qa_failed", "failed"].includes(draft.status)) throw new Error(`Cannot approve a draft with status "${draft.status}".`);

  const style = await loadStyle(ctx);
  const dossier = draft.dossier_id ? maybe(await ctx.db.from("research_dossiers").select("sources").eq("id", draft.dossier_id).maybeSingle(), "Load dossier") : null;
  const topic = draft.topic_id ? maybe(await ctx.db.from("topics").select("user_notes").eq("id", draft.topic_id).maybeSingle(), "Load topic") : null;

  // Re-run deterministic rules on the exact text being approved.
  // Batch-inserted hashtags share created_at, so tie-break by tag for deterministic hash matching at publish.
  const { data: tagRows } = await ctx.db.from("hashtag_suggestions").select("tag").eq("draft_id", draftId).eq("accepted", true).order("created_at").order("tag", { ascending: true });
  const tags = (tagRows ?? []).map((t) => t.tag as string);
  const finalText = composeFinalPost(draft.content, tags);
  const findings = runRuleChecks(finalText, {
    style,
    allowedUrls: ((dossier?.sources ?? []) as { url: string; fetched: boolean }[]).filter((s) => s.fetched).map((s) => s.url),
    authorContext: [style.personal_context, topic?.user_notes ?? ""].join("\n"),
  });
  const hard = blockingFindings(findings).filter((f) => HARD_RULES.has(f.rule));
  if (hard.length) throw new Error(`Cannot approve: ${hard.map((f) => f.message).join(" ")}`);

  const { data: lastEval } = await ctx.db
    .from("editorial_evaluations")
    .select("passed, gate_failures, draft_version")
    .eq("draft_id", draftId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const failingGates = lastEval && !lastEval.passed ? ((lastEval.gate_failures as string[]) ?? []) : [];
  const otherBlocks = blockingFindings(findings).filter((f) => !HARD_RULES.has(f.rule));
  if ((failingGates.length || otherBlocks.length) && !opts.acknowledgeQa) {
    throw new Error("QA flagged problems with this draft. Review the evaluation, fix the issues or re-run QA — or explicitly confirm you have verified them yourself.");
  }
  if (failingGates.some((g) => !OVERRIDABLE_GATES.has(g))) throw new Error("This draft has a non-overridable QA failure.");

  const admin = createAdminClient();
  const { data: recent } = await admin.from("published_posts").select("id, content").eq("user_id", ctx.userId).order("published_at", { ascending: false }).limit(50);
  const similar = findSimilarPublished(finalText, (recent ?? []) as { id: string; content: string }[], 0.8);
  if (similar) throw new Error(`This post is ${Math.round(similar.similarity * 100)}% similar to one you already published.`);

  const hash = contentHash(finalText);
  const now = new Date().toISOString();
  await ctx.db.from("drafts").update({ status: "approved", approved_at: now, approved_content_hash: hash, rejection_reason: null }).eq("id", draftId);
  await ctx.db.from("draft_revisions").insert({ user_id: ctx.userId, draft_id: draftId, version: draft.version, content: draft.content, origin: "approved" });

  // Learning signal: generated vs approved.
  const diff = computeEditDiff(draft.generated_content, draft.content);
  await ctx.db.from("feedback_events").insert({
    user_id: ctx.userId,
    kind: "draft_approved",
    draft_id: draftId,
    topic_id: draft.topic_id,
    details: {
      diff,
      generated: draft.generated_content.slice(0, 6000),
      approved: draft.content.slice(0, 6000),
      qa_overridden: failingGates.length > 0 || otherBlocks.length > 0,
      overridden_gates: failingGates,
    },
  });
  if (diff.changed) {
    await ctx.db.from("writing_samples").insert({
      user_id: ctx.userId,
      title: draft.title || "Approved draft",
      content: draft.content.split(/\n\s*Sources?:/)[0].trim(),
      kind: "approved_draft",
      pillar_id: draft.pillar_id,
      use_as_reference: true,
    });
  }

  // Auto-schedule at the next optimal LinkedIn slot in the user's timezone.
  const prefs = await loadPreferences(ctx);
  const [{ data: activeSchedules }, { data: recentPub }] = await Promise.all([
    ctx.db.from("publishing_schedule").select("scheduled_for").eq("user_id", ctx.userId).in("status", ["scheduled", "publishing"]),
    ctx.db.from("published_posts").select("published_at").eq("user_id", ctx.userId).order("published_at", { ascending: false }).limit(5),
  ]);
  const occupiedAt = [
    ...(activeSchedules ?? []).map((s) => s.scheduled_for as string),
    ...(recentPub ?? []).map((p) => p.published_at as string),
  ];
  const slot = nextOptimalSlot({
    now: new Date(),
    timeZone: prefs.timezone,
    defaultPublishHour: prefs.default_publish_hour,
    defaultPublishMinute: env.publishMinute(),
    targetPostsPerWeek: prefs.target_posts_per_week,
    occupiedAt,
  });
  const scheduled = await scheduleDraft(ctx, draftId, slot);
  const istWeekday = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Kolkata", weekday: "short" }).format(slot);
  if (istWeekday === "Wed") {
    try {
      await ensureCarouselForDraft(ctx, draftId, ymdInTz(slot, "Asia/Kolkata"));
    } catch (e) {
      console.warn(`[editorial] non-blocking Wednesday carousel generation warning for ${draftId}:`, e);
    }
  }
  return { approved: true, edited: diff.changed, scheduledFor: slot.toISOString(), timeZone: prefs.timezone, method: scheduled.method };
}

export async function unapproveDraft(ctx: PipelineCtx, draftId: string) {
  const draft = await getDraft(ctx, draftId);
  if (draft.status === "published" || draft.status === "publishing") throw new Error("Already published or publishing.");
  await ctx.db.from("publishing_schedule").update({ status: "cancelled" }).eq("draft_id", draftId).eq("user_id", ctx.userId).in("status", ["scheduled", "needs_attention"]);
  await ctx.db.from("drafts").update({ status: "pending_review", approved_at: null, approved_content_hash: null }).eq("id", draftId);
}

export async function rejectDraft(ctx: PipelineCtx, draftId: string, reason: string) {
  const draft = await getDraft(ctx, draftId);
  if (["published", "publishing"].includes(draft.status)) throw new Error("Cannot reject a published post.");
  await ctx.db.from("publishing_schedule").update({ status: "cancelled" }).eq("draft_id", draftId).eq("user_id", ctx.userId).in("status", ["scheduled", "needs_attention"]);
  await ctx.db.from("drafts").update({ status: "rejected", rejection_reason: reason || null, approved_at: null, approved_content_hash: null }).eq("id", draftId);
  await ctx.db.from("feedback_events").insert({ user_id: ctx.userId, kind: "draft_rejected", draft_id: draftId, topic_id: draft.topic_id, reason: reason || null });
}

export async function setHashtagAccepted(ctx: PipelineCtx, suggestionId: string, accepted: boolean) {
  const { data: s } = await ctx.db.from("hashtag_suggestions").select("draft_id").eq("id", suggestionId).single();
  if (!s) throw new Error("Hashtag not found");
  await assertEditable(ctx, s.draft_id as string);
  await ctx.db.from("hashtag_suggestions").update({ accepted }).eq("id", suggestionId);
  await invalidateApproval(ctx, s.draft_id as string);
}

export async function addHashtag(ctx: PipelineCtx, draftId: string, tag: string, reason: string) {
  await assertEditable(ctx, draftId);
  const clean = tag.replace(/^[#＃]+/, "").replace(/[^A-Za-z0-9]/g, "");
  if (!/^[A-Za-z][A-Za-z0-9]{1,49}$/.test(clean)) throw new Error("Hashtags must start with a letter and contain only letters and digits.");
  const { count } = await ctx.db.from("hashtag_suggestions").select("id", { count: "exact", head: true }).eq("draft_id", draftId).eq("accepted", true);
  if ((count ?? 0) >= 6) throw new Error("Maximum of 6 hashtags.");
  const { error } = await ctx.db.from("hashtag_suggestions").upsert({ user_id: ctx.userId, draft_id: draftId, tag: clean, reason: reason || "Added manually.", accepted: true }, { onConflict: "draft_id,tag" });
  if (error) throw new Error(error.message);
  await invalidateApproval(ctx, draftId);
}

export async function setMentionAccepted(ctx: PipelineCtx, suggestionId: string, accepted: boolean) {
  const { data: s } = await ctx.db.from("mention_suggestions").select("draft_id, account:account_registry(urn_verified, entity_urn)").eq("id", suggestionId).single();
  if (!s) throw new Error("Mention not found");
  const acct = (Array.isArray(s.account) ? s.account[0] : s.account) as { urn_verified: boolean; entity_urn: string | null } | null;
  if (accepted && !(acct?.urn_verified && acct.entity_urn)) {
    throw new Error("This account has no verified LinkedIn URN, so it cannot be tagged. Verify its URN in the Account Registry first.");
  }
  await assertEditable(ctx, s.draft_id as string);
  await ctx.db.from("mention_suggestions").update({ accepted }).eq("id", suggestionId);
  await invalidateApproval(ctx, s.draft_id as string);
}

async function assertEditable(ctx: PipelineCtx, draftId: string) {
  const d = await getDraft(ctx, draftId);
  if (["scheduled", "publishing", "published"].includes(d.status)) throw new Error("Unschedule this draft before changing it.");
}

async function invalidateApproval(ctx: PipelineCtx, draftId: string) {
  await ctx.db.from("drafts").update({ status: "pending_review", approved_at: null, approved_content_hash: null }).eq("id", draftId).eq("status", "approved");
}

export async function scheduleDraft(ctx: PipelineCtx, draftId: string, when: Date) {
  if (Number.isNaN(when.getTime())) throw new Error("Invalid date");
  if (when.getTime() < Date.now() - 60_000) throw new Error("Choose a time in the future.");
  const publishable = await loadPublishableDraft(ctx.userId, draftId);
  const check = checkPublishable(publishable);
  if (!check.ok) throw new Error(check.reason);

  const conn = await getConnectionStatus(ctx.userId);
  const method = conn.connected && conn.canPost ? "api" : "manual";
  const key = `${draftId}:${check.hash}`;
  const admin = createAdminClient();
  const { data: existing } = await admin.from("publishing_schedule").select("id, status").eq("idempotency_key", key).maybeSingle();
  if (existing?.status === "published") throw new Error("This exact content has already been published.");
  if (existing?.status === "publishing") throw new Error("This post is being published right now.");

  // Cancel any other live schedule for this draft (e.g. for an older approved version).
  await ctx.db.from("publishing_schedule").update({ status: "cancelled" }).eq("draft_id", draftId).eq("user_id", ctx.userId).in("status", ["scheduled", "needs_attention"]).neq("idempotency_key", key);

  if (existing) {
    await ctx.db.from("publishing_schedule").update({ scheduled_for: when.toISOString(), status: "scheduled", method, last_error: null, attempts: 0, locked_at: null }).eq("id", existing.id);
  } else {
    const { error } = await ctx.db.from("publishing_schedule").insert({ user_id: ctx.userId, draft_id: draftId, scheduled_for: when.toISOString(), method, idempotency_key: key });
    if (error) throw new Error(`Could not schedule: ${error.message}`);
  }
  await ctx.db.from("drafts").update({ status: "scheduled" }).eq("id", draftId);
  return { method };
}

export async function cancelSchedule(ctx: PipelineCtx, scheduleId: string) {
  const { data: s } = await ctx.db.from("publishing_schedule").select("draft_id, status").eq("id", scheduleId).eq("user_id", ctx.userId).single();
  if (!s) throw new Error("Schedule not found");
  if (s.status === "publishing" || s.status === "published") throw new Error("Already publishing/published.");
  await ctx.db.from("publishing_schedule").update({ status: "cancelled" }).eq("id", scheduleId);
  await ctx.db.from("drafts").update({ status: "approved" }).eq("id", s.draft_id).eq("status", "scheduled");
}

/** After checking LinkedIn manually, the user confirms the post does NOT exist and retries. */
export async function retrySchedule(ctx: PipelineCtx, scheduleId: string) {
  const { data: s } = await ctx.db.from("publishing_schedule").select("status, draft_id").eq("id", scheduleId).eq("user_id", ctx.userId).single();
  if (!s || !["needs_attention", "failed"].includes(s.status)) throw new Error("Only failed or needs-attention schedules can be retried.");
  const check = checkPublishable(await loadPublishableDraft(ctx.userId, s.draft_id));
  if (!check.ok) throw new Error(check.reason);
  await ctx.db.from("publishing_schedule").update({ status: "scheduled", scheduled_for: new Date().toISOString(), attempts: 0, last_error: null }).eq("id", scheduleId);
  await ctx.db.from("drafts").update({ status: "scheduled" }).eq("id", s.draft_id);
}

/** Manual/export workflow: the user posted it themselves on LinkedIn. */
export async function markPublishedManually(ctx: PipelineCtx, draftId: string, postUrl: string | null) {
  if (postUrl && !/^https:\/\/(www\.)?linkedin\.com\//.test(postUrl)) throw new Error("Post URL must be a linkedin.com URL.");
  const publishable = await loadPublishableDraft(ctx.userId, draftId);
  const check = checkPublishable(publishable);
  if (!check.ok) throw new Error(check.reason);
  const admin = createAdminClient();
  const { data: dup } = await admin.from("published_posts").select("id").eq("user_id", ctx.userId).eq("content_hash", check.hash).maybeSingle();
  if (dup) throw new Error("This exact content is already recorded as published.");
  const urn = postUrl?.match(/(urn:li:(?:share|ugcPost|activity):\d+)/)?.[1] ?? null;
  const { error } = await admin.from("published_posts").insert({
    user_id: ctx.userId,
    draft_id: draftId,
    topic_id: publishable!.topic_id,
    pillar_id: publishable!.pillar_id,
    format: publishable!.format,
    content: check.finalText,
    content_hash: check.hash,
    method: "manual",
    linkedin_post_urn: urn,
    post_url: postUrl,
  });
  if (error) throw new Error(`Could not record publication: ${error.message}`);
  await admin.from("publishing_schedule").update({ status: "published" }).eq("draft_id", draftId).eq("user_id", ctx.userId).in("status", ["scheduled", "needs_attention", "failed"]);
  await admin.from("drafts").update({ status: "published" }).eq("id", draftId).eq("user_id", ctx.userId);
}
