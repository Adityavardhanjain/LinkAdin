import { contentHash } from "@/lib/crypto";
import { findSimilarPublished } from "@/server/services/dedup";
import type { VisualCardSpec } from "./card-image";
import { composeFinalPost, toLittleText, type ComposeMention } from "./compose";
import { rewriteLinksForTracking } from "./click-tracker";
import type { CreatePostOutcome, PostMedia } from "./linkedin-client";

/**
 * Publishing orchestration with injected dependencies so every safety rule is
 * unit-testable without touching LinkedIn:
 *  1. Never publish an unapproved draft.
 *  2. Never publish content that changed after approval (hash check).
 *  3. Never publish the same content twice (hash + similarity check).
 *  4. Never blindly retry an ambiguous failure.
 */

export interface PublishableDraft {
  id: string;
  title?: string;
  status: string;
  approved_at: string | null;
  approved_content_hash: string | null;
  content: string;
  image_url?: string | null;
  image_alt?: string | null;
  topic_id: string | null;
  pillar_id: string | null;
  pillar_name?: string | null;
  source_name?: string | null;
  source_domain?: string | null;
  source_urls?: string[];
  app_url?: string;
  visual_card?: VisualCardSpec | null;
  carousel?: { pdf_url: string; title: string } | null;
  first_comment?: string | null;
  first_comment_enabled?: boolean;
  format: string | null;
  hashtags: string[]; // accepted
  mentions: (ComposeMention & { verified: boolean })[]; // accepted
}

export interface ScheduleRow {
  id: string;
  draft_id: string;
  attempts: number;
}

export interface PublishRepo {
  getDraft(id: string): Promise<PublishableDraft | null>;
  findPublishedByHash(hash: string): Promise<{ id: string } | null>;
  recentPublished(): Promise<{ id: string; content: string }[]>;
  recordAttempt(a: { scheduleId: string | null; draftId: string; outcome: "success" | "retryable_error" | "permanent_error" | "ambiguous" | "blocked"; httpStatus: number | null; error: string | null; postUrn: string | null }): Promise<void>;
  updateSchedule(id: string, patch: { status: string; last_error?: string | null; scheduled_for?: string; locked_at?: null }): Promise<void>;
  updateDraftStatus(id: string, status: string): Promise<void>;
  insertPublished(p: { draftId: string; topicId: string | null; pillarId: string | null; format: string | null; content: string; hash: string; postUrn: string; postUrl: string }): Promise<void>;
  recordFirstComment?(draftId: string, status: string): Promise<void>;
}

export interface LinkedInGateway {
  /** Returns a valid token & member URN, or a reason publishing is unavailable. */
  getAccess(): Promise<{ ok: true; accessToken: string; memberUrn: string } | { ok: false; reason: string }>;
  uploadCarousel?(accessToken: string, ownerUrn: string, draft: PublishableDraft): Promise<{ ok: true; documentUrn: string } | { ok: false; reason: string }>;
  uploadImage?(accessToken: string, ownerUrn: string, imageUrl: string): Promise<{ ok: true; imageUrn: string } | { ok: false; reason: string }>;
  uploadGeneratedCard?(accessToken: string, ownerUrn: string, draft: PublishableDraft): Promise<{ ok: true; imageUrn: string } | { ok: false; reason: string }>;
  createPost(accessToken: string, authorUrn: string, commentary: string, media?: PostMedia): Promise<CreatePostOutcome>;
  createComment?(accessToken: string, actorUrn: string, postUrn: string, text: string): Promise<{ ok: true; commentUrn: string | null } | { ok: false; status?: number | null; reason: string }>;
  postUrl(urn: string): string;
}

export type PublishResult =
  | { status: "published"; postUrn: string }
  | { status: "blocked"; reason: string }
  | { status: "retry_scheduled"; reason: string; nextAttemptAt: string }
  | { status: "failed"; reason: string }
  | { status: "needs_attention"; reason: string };

export const MAX_ATTEMPTS = 3;
export const PUBLISHABLE_STATUSES = new Set(["approved", "scheduled", "publishing"]);

/** Validates that a draft may be published right now. Returns the final text + hash. */
export function checkPublishable(draft: PublishableDraft | null): { ok: true; finalText: string; hash: string } | { ok: false; reason: string } {
  if (!draft) return { ok: false, reason: "Draft not found" };
  if (!PUBLISHABLE_STATUSES.has(draft.status) || !draft.approved_at || !draft.approved_content_hash) {
    return { ok: false, reason: "Draft is not approved — human approval is mandatory" };
  }
  const finalText = composeFinalPost(draft.content, draft.hashtags);
  const hash = contentHash(finalText);
  if (hash !== draft.approved_content_hash) {
    return { ok: false, reason: "Content or hashtags changed after approval — re-approve before publishing" };
  }
  return { ok: true, finalText, hash };
}

export async function publishSchedule(
  schedule: ScheduleRow,
  deps: { repo: PublishRepo; linkedin: LinkedInGateway; now?: () => Date },
): Promise<PublishResult> {
  const { repo, linkedin } = deps;
  const now = deps.now ?? (() => new Date());

  const draft = await repo.getDraft(schedule.draft_id);
  const check = checkPublishable(draft);
  const block = async (reason: string): Promise<PublishResult> => {
    await repo.recordAttempt({ scheduleId: schedule.id, draftId: schedule.draft_id, outcome: "blocked", httpStatus: null, error: reason, postUrn: null });
    await repo.updateSchedule(schedule.id, { status: "failed", last_error: reason, locked_at: null });
    return { status: "blocked", reason };
  };
  if (!check.ok) return block(check.reason);

  if (await repo.findPublishedByHash(check.hash)) return block("Identical content has already been published");
  const similar = findSimilarPublished(check.finalText, await repo.recentPublished(), 0.8);
  if (similar) return block(`Content is ${Math.round(similar.similarity * 100)}% similar to an already published post`);

  const access = await linkedin.getAccess();
  if (!access.ok) {
    await repo.recordAttempt({ scheduleId: schedule.id, draftId: draft!.id, outcome: "blocked", httpStatus: null, error: access.reason, postUrn: null });
    await repo.updateSchedule(schedule.id, { status: "needs_attention", last_error: access.reason, locked_at: null });
    return { status: "needs_attention", reason: access.reason };
  }

  const linkable = draft!.mentions.filter((m) => m.verified);
  const outboundText =
    draft!.app_url && draft!.source_urls?.length
      ? rewriteLinksForTracking(check.finalText, draft!.app_url, draft!.id, draft!.source_urls)
      : check.finalText;
  const { commentary } = toLittleText(outboundText, linkable);
  await repo.updateDraftStatus(draft!.id, "publishing");

  let media: PostMedia | undefined;
  const isWednesdayIst =
    new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Kolkata", weekday: "short" }).format(now()) === "Wed";
  if (isWednesdayIst && draft!.carousel?.pdf_url && linkedin.uploadCarousel) {
    const car = await linkedin.uploadCarousel(access.accessToken, access.memberUrn, draft!);
    if (car.ok) {
      media = { id: car.documentUrn, title: draft!.carousel.title || draft!.title || "Weekly Breakdown" };
    } else {
      console.warn(`[publish] carousel upload failed for draft ${draft!.id}: ${car.reason}`);
    }
  }
  const badIconUrl = draft!.image_url && /(\/icons?\/|\/social\/|static\/browse|bibsonomy|mendeley|favicon)/i.test(draft!.image_url);
  if (!media && draft!.image_url && !badIconUrl && linkedin.uploadImage) {
    const up = await linkedin.uploadImage(access.accessToken, access.memberUrn, draft!.image_url);
    if (up.ok) {
      const cleanAlt = draft!.image_alt && !/^(\[uncaptioned|refer to caption)/i.test(draft!.image_alt.trim()) ? draft!.image_alt : draft!.title;
      media = { id: up.imageUrn, altText: cleanAlt ?? undefined };
    } else {
      console.warn(`[publish] source image upload failed for draft ${draft!.id}: ${up.reason}`);
    }
  }
  if (!media && linkedin.uploadGeneratedCard) {
    const fallback = await linkedin.uploadGeneratedCard(access.accessToken, access.memberUrn, draft!);
    if (fallback.ok) media = { id: fallback.imageUrn, altText: draft!.title ?? undefined };
    else console.warn(`[publish] fallback card upload failed for draft ${draft!.id}: ${fallback.reason}`);
  }

  const outcome = await linkedin.createPost(access.accessToken, access.memberUrn, commentary, media);

  switch (outcome.kind) {
    case "success": {
      await repo.insertPublished({
        draftId: draft!.id,
        topicId: draft!.topic_id,
        pillarId: draft!.pillar_id,
        format: draft!.format,
        content: check.finalText,
        hash: check.hash,
        postUrn: outcome.postUrn,
        postUrl: linkedin.postUrl(outcome.postUrn),
      });
      await repo.recordAttempt({ scheduleId: schedule.id, draftId: draft!.id, outcome: "success", httpStatus: outcome.status, error: null, postUrn: outcome.postUrn });
      await repo.updateSchedule(schedule.id, { status: "published", last_error: null, locked_at: null });
      await repo.updateDraftStatus(draft!.id, "published");
      if (draft!.first_comment_enabled !== false && draft!.first_comment?.trim() && linkedin.createComment) {
        try {
          const allowedSource = (draft!.source_urls ?? []).find((u) => /^https?:\/\//i.test(u));
          const commentText = allowedSource
            ? `${draft!.first_comment.trim()}\n\nSource: ${allowedSource}`
            : draft!.first_comment.trim();
          const cRes = await linkedin.createComment(access.accessToken, access.memberUrn, outcome.postUrn, commentText);
          await repo.recordFirstComment?.(draft!.id, cRes.ok ? (cRes.commentUrn ?? "posted") : `error: ${cRes.reason}`);
        } catch (ce) {
          await repo.recordFirstComment?.(draft!.id, `error: ${ce instanceof Error ? ce.message : String(ce)}`);
        }
      }
      return { status: "published", postUrn: outcome.postUrn };
    }
    case "retryable": {
      await repo.recordAttempt({ scheduleId: schedule.id, draftId: draft!.id, outcome: "retryable_error", httpStatus: outcome.status, error: outcome.error, postUrn: null });
      if (schedule.attempts >= MAX_ATTEMPTS) {
        await repo.updateSchedule(schedule.id, { status: "failed", last_error: `Gave up after ${schedule.attempts} attempts: ${outcome.error}`, locked_at: null });
        await repo.updateDraftStatus(draft!.id, "scheduled");
        return { status: "failed", reason: outcome.error };
      }
      const delaySec = Math.max(outcome.retryAfterSec ?? 0, 300 * 2 ** (schedule.attempts - 1));
      const next = new Date(now().getTime() + delaySec * 1000).toISOString();
      await repo.updateSchedule(schedule.id, { status: "scheduled", last_error: outcome.error, scheduled_for: next, locked_at: null });
      await repo.updateDraftStatus(draft!.id, "scheduled");
      return { status: "retry_scheduled", reason: outcome.error, nextAttemptAt: next };
    }
    case "permanent": {
      await repo.recordAttempt({ scheduleId: schedule.id, draftId: draft!.id, outcome: "permanent_error", httpStatus: outcome.status, error: outcome.error, postUrn: null });
      await repo.updateSchedule(schedule.id, { status: "failed", last_error: outcome.error, locked_at: null });
      await repo.updateDraftStatus(draft!.id, "failed");
      return { status: "failed", reason: outcome.error };
    }
    case "ambiguous": {
      await repo.recordAttempt({ scheduleId: schedule.id, draftId: draft!.id, outcome: "ambiguous", httpStatus: outcome.status, error: outcome.error, postUrn: null });
      await repo.updateSchedule(schedule.id, {
        status: "needs_attention",
        last_error: `${outcome.error}. Check your LinkedIn profile: if the post exists, mark it as published; otherwise retry.`,
        locked_at: null,
      });
      await repo.updateDraftStatus(draft!.id, "scheduled");
      return { status: "needs_attention", reason: outcome.error };
    }
  }
}
