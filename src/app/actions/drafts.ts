"use server";

import { userPipelineCtx } from "@/lib/auth";
import { formatDate, localToUtc } from "@/lib/dates";
import type { PostFormat } from "@/lib/types";
import { act, str, type ActionResult } from "@/server/action-util";
import { loadPreferences } from "@/server/pipeline/context";
import {
  addHashtag,
  approveDraft,
  cancelSchedule,
  markPublishedManually,
  rejectDraft,
  retrySchedule,
  saveDraftEdit,
  saveDraftImage,
  scheduleDraft,
  setHashtagAccepted,
  setMentionAccepted,
  unapproveDraft,
} from "@/server/pipeline/editorial";
import { evaluateDraft } from "@/server/pipeline/evaluate";
import { generateDraft } from "@/server/pipeline/generate";

const FORMATS = new Set(["technical_insight", "research_breakdown", "project_update", "commentary"]);
const p = (id: string) => [`/editorial/${id}`, "/editorial", "/calendar", "/"];

export async function saveDraftAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "draftId");
  return act(async () => {
    const r = await saveDraftEdit(await userPipelineCtx(), id, String(fd.get("content") ?? ""));
    return r.changed ? "Saved. Re-run QA to re-check your edits." : "No changes.";
  }, p(id));
}

export async function updateDraftImageAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "draftId");
  return act(async () => {
    const clear = str(fd, "clear") === "true";
    await saveDraftImage(await userPipelineCtx(), id, clear ? null : str(fd, "imageUrl"), clear ? null : str(fd, "imageAlt"));
    return clear ? "Image removed." : "Post image saved.";
  }, p(id));
}

export async function rerunQaAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "draftId");
  return act(async () => {
    const r = await evaluateDraft(await userPipelineCtx(), id);
    return r.passed ? `QA passed (${Math.round(r.overall_score)}/100).` : `QA did not pass (${Math.round(r.overall_score)}/100). See the evaluation for details.`;
  }, p(id));
}

export async function approveDraftAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "draftId");
  return act(async () => {
    const r = await approveDraft(await userPipelineCtx(), id, { acknowledgeQa: str(fd, "acknowledge") === "on" });
    const when = formatDate(r.scheduledFor, r.timeZone, true);
    const how = r.method === "api" ? "for automatic LinkedIn publishing" : "as a manual reminder";
    return `Approved & scheduled ${how} on ${when} (${r.timeZone}).${r.edited ? " Your edits were also recorded to improve future drafts." : ""}`;
  }, p(id));
}

export async function unapproveDraftAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "draftId");
  return act(async () => {
    await unapproveDraft(await userPipelineCtx(), id);
    return "Moved back to review.";
  }, p(id));
}

export async function rejectDraftAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "draftId");
  return act(async () => {
    await rejectDraft(await userPipelineCtx(), id, str(fd, "reason"));
    return "Rejected.";
  }, p(id));
}

export async function regenerateDraftAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "draftId");
  return act(async () => {
    const ctx = await userPipelineCtx();
    const { data: d } = await ctx.db.from("drafts").select("topic_id").eq("id", id).eq("user_id", ctx.userId).single();
    if (!d?.topic_id) throw new Error("This draft has no topic to regenerate from.");
    const format = str(fd, "format");
    const r = await generateDraft(ctx, d.topic_id, {
      manual: true,
      regenerateDraftId: id,
      format: FORMATS.has(format) ? (format as PostFormat) : undefined,
      instruction: str(fd, "instruction") || undefined,
    });
    return r.passed ? `Regenerated — QA passed (${Math.round(r.score)}/100).` : `Regenerated — QA did not pass (${Math.round(r.score)}/100).`;
  }, p(id));
}

export async function toggleHashtagAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "draftId");
  return act(async () => {
    await setHashtagAccepted(await userPipelineCtx(), str(fd, "suggestionId"), str(fd, "accepted") === "true");
  }, p(id));
}

export async function addHashtagAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "draftId");
  return act(async () => {
    await addHashtag(await userPipelineCtx(), id, str(fd, "tag"), str(fd, "reason"));
    return "Hashtag added.";
  }, p(id));
}

export async function toggleMentionAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "draftId");
  return act(async () => {
    await setMentionAccepted(await userPipelineCtx(), str(fd, "suggestionId"), str(fd, "accepted") === "true");
  }, p(id));
}

export async function scheduleDraftAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "draftId");
  return act(async () => {
    const ctx = await userPipelineCtx();
    const prefs = await loadPreferences(ctx);
    const when = localToUtc(str(fd, "when"), prefs.timezone);
    const r = await scheduleDraft(ctx, id, when);
    return r.method === "api"
      ? "Scheduled — it will be published automatically via the LinkedIn API at that time."
      : "Scheduled as a reminder. LinkedIn publishing isn't connected, so you'll publish it manually (copy/export) and mark it as published.";
  }, p(id));
}

export async function cancelScheduleAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return act(async () => {
    await cancelSchedule(await userPipelineCtx(), str(fd, "scheduleId"));
    return "Schedule cancelled.";
  }, p(str(fd, "draftId")));
}

export async function retryScheduleAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return act(async () => {
    if (str(fd, "confirmChecked") !== "on") throw new Error("Confirm that you checked LinkedIn and the post does not exist.");
    await retrySchedule(await userPipelineCtx(), str(fd, "scheduleId"));
    return "Queued for the next publishing run.";
  }, p(str(fd, "draftId")));
}

export async function markPublishedAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const id = str(fd, "draftId");
  return act(async () => {
    await markPublishedManually(await userPipelineCtx(), id, str(fd, "postUrl") || null);
    return "Recorded as published.";
  }, [...p(id), "/analytics"]);
}
