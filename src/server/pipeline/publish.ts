import "server-only";
import { env, getLinkedInConfig } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/server";
import { renderEditorialCardPng, type VisualCardSpec } from "@/server/services/publishing/card-image";
import { createComment, createPost, postUrlFromUrn, uploadDocumentBytes, uploadImageBytes, uploadImageFromUrl } from "@/server/services/publishing/linkedin-client";
import { publishSchedule, type LinkedInGateway, type PublishableDraft, type PublishRepo, type PublishResult } from "@/server/services/publishing/publisher";
import { getValidAccessToken } from "@/server/services/publishing/tokens";
import { RunLogger, type PipelineCtx } from "./context";

/** Loads a draft together with its ACCEPTED hashtags and mentions. */
export async function loadPublishableDraft(userId: string, draftId: string): Promise<PublishableDraft | null> {
  const admin = createAdminClient();
  const { data: d } = await admin.from("drafts").select("*").eq("id", draftId).eq("user_id", userId).maybeSingle();
  if (!d) return null;
  const [{ data: tags }, { data: mentions }, { data: pillar }] = await Promise.all([
    // Tie-break on tag so approval hash matches composeFinalPost even when batch rows share created_at.
    admin.from("hashtag_suggestions").select("tag, created_at").eq("draft_id", draftId).eq("accepted", true).order("created_at").order("tag", { ascending: true }),
    admin.from("mention_suggestions").select("accepted, account:account_registry(name, entity_urn, urn_verified)").eq("draft_id", draftId).eq("accepted", true),
    d.pillar_id ? admin.from("content_pillars").select("name").eq("id", d.pillar_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const rawLinks = (d.source_links as { url?: string; title?: string }[] | null) ?? [];
  const sourceUrls = rawLinks.map((s) => s.url ?? "").filter(Boolean);
  const firstSourceUrl = sourceUrls[0] ?? null;
  let sourceDomain: string | null = null;
  if (firstSourceUrl) {
    try {
      sourceDomain = new URL(firstSourceUrl).hostname;
    } catch {
      sourceDomain = null;
    }
  }
  const meta = (d.generation_meta as Record<string, unknown> | null) ?? {};
  const car = meta.carousel as { pdf_url?: string; title?: string } | undefined;
  return {
    id: d.id,
    title: d.title ?? "",
    status: d.status,
    approved_at: d.approved_at,
    approved_content_hash: d.approved_content_hash,
    content: d.content,
    image_url: d.image_url ?? null,
    image_alt: d.image_alt ?? null,
    topic_id: d.topic_id,
    pillar_id: d.pillar_id,
    pillar_name: (pillar?.name as string | undefined) ?? null,
    source_name: rawLinks[0]?.title ?? null,
    source_domain: sourceDomain,
    source_urls: sourceUrls,
    app_url: env.appUrl(),
    visual_card: (meta.visual_card as VisualCardSpec | undefined) ?? null,
    carousel: car?.pdf_url ? { pdf_url: car.pdf_url, title: car.title || d.title || "Weekly Breakdown" } : null,
    first_comment: typeof meta.first_comment === "string" ? meta.first_comment : null,
    first_comment_enabled: env.firstCommentEnabled(),
    format: d.format,
    hashtags: (tags ?? []).map((t) => t.tag as string),
    mentions: (mentions ?? [])
      .map((m) => (Array.isArray(m.account) ? m.account[0] : m.account) as { name: string; entity_urn: string | null; urn_verified: boolean } | null)
      .filter((a): a is { name: string; entity_urn: string | null; urn_verified: boolean } => !!a)
      .map((a) => ({ name: a.name, urn: a.entity_urn ?? "", verified: !!(a.urn_verified && a.entity_urn) })),
  };
}

export function supabasePublishRepo(userId: string): PublishRepo {
  const admin = createAdminClient();
  return {
    getDraft: (id) => loadPublishableDraft(userId, id),
    async findPublishedByHash(hash) {
      const { data } = await admin.from("published_posts").select("id").eq("user_id", userId).eq("content_hash", hash).maybeSingle();
      return data ? { id: data.id as string } : null;
    },
    async recentPublished() {
      const { data } = await admin.from("published_posts").select("id, content").eq("user_id", userId).order("published_at", { ascending: false }).limit(50);
      return (data ?? []) as { id: string; content: string }[];
    },
    async recordAttempt(a) {
      await admin.from("publish_attempts").insert({
        user_id: userId,
        schedule_id: a.scheduleId,
        draft_id: a.draftId,
        outcome: a.outcome,
        http_status: a.httpStatus,
        error: a.error?.slice(0, 2000) ?? null,
        linkedin_post_urn: a.postUrn,
      });
    },
    async updateSchedule(id, patch) {
      await admin.from("publishing_schedule").update(patch).eq("id", id).eq("user_id", userId);
    },
    async updateDraftStatus(id, status) {
      await admin.from("drafts").update({ status }).eq("id", id).eq("user_id", userId);
    },
    async insertPublished(p) {
      const { error } = await admin.from("published_posts").insert({
        user_id: userId,
        draft_id: p.draftId,
        topic_id: p.topicId,
        pillar_id: p.pillarId,
        format: p.format,
        content: p.content,
        content_hash: p.hash,
        method: "api",
        linkedin_post_urn: p.postUrn,
        post_url: p.postUrl,
      });
      // The post exists on LinkedIn at this point; a DB error must not trigger a re-publish.
      if (error) console.error(`[publish] post ${p.postUrn} created but logging failed: ${error.message}`);
    },
    async recordFirstComment(draftId, status) {
      const { data: d } = await admin.from("drafts").select("generation_meta").eq("id", draftId).maybeSingle();
      const meta = (d?.generation_meta as Record<string, unknown> | null) ?? {};
      await admin.from("drafts").update({ generation_meta: { ...meta, first_comment_status: status } }).eq("id", draftId);
    },
  };
}

export function linkedInGateway(userId: string): LinkedInGateway {
  return {
    async getAccess() {
      const access = await getValidAccessToken(userId);
      if (!access.ok) return access;
      if (access.scopes.length && !access.scopes.includes("w_member_social")) {
        return { ok: false, reason: "Connected LinkedIn token lacks the w_member_social scope (add the 'Share on LinkedIn' product and reconnect)" };
      }
      return { ok: true, accessToken: access.accessToken, memberUrn: access.memberUrn };
    },
    async uploadCarousel(accessToken, ownerUrn, draft) {
      try {
        if (!draft.carousel?.pdf_url) return { ok: false, reason: "No carousel PDF configured" };
        const res = await fetch(draft.carousel.pdf_url, { signal: AbortSignal.timeout(15000) });
        if (!res.ok) return { ok: false, reason: `Carousel PDF fetch returned ${res.status}` };
        const bytes = await res.arrayBuffer();
        if (bytes.byteLength < 1024) return { ok: false, reason: "Carousel PDF too small" };
        return uploadDocumentBytes({ accessToken, apiVersion: getLinkedInConfig().apiVersion, ownerUrn, bytes });
      } catch (e) {
        return { ok: false, reason: e instanceof Error ? e.message : String(e) };
      }
    },
    uploadImage: (accessToken, ownerUrn, imageUrl) =>
      uploadImageFromUrl({ accessToken, apiVersion: getLinkedInConfig().apiVersion, ownerUrn, imageUrl }),
    async uploadGeneratedCard(accessToken, ownerUrn, draft) {
      try {
        const bytes = await renderEditorialCardPng({
          pillar: draft.pillar_name,
          title: draft.title || "Technical Insight",
          takeaway: draft.content,
          sourceName: draft.source_name,
          sourceDomain: draft.source_domain,
          spec: draft.visual_card,
        });
        return uploadImageBytes({ accessToken, apiVersion: getLinkedInConfig().apiVersion, ownerUrn, bytes, contentType: "image/png" });
      } catch (e) {
        return { ok: false, reason: e instanceof Error ? e.message : String(e) };
      }
    },
    createPost: (accessToken, authorUrn, commentary, media) =>
      createPost({ accessToken, apiVersion: getLinkedInConfig().apiVersion, authorUrn, commentary, media }),
    createComment: (accessToken, actorUrn, postUrn, text) =>
      createComment({ accessToken, apiVersion: getLinkedInConfig().apiVersion, actorUrn, postUrn, text }),
    postUrl: postUrlFromUrn,
  };
}

/**
 * Stage 7 — Publish approved posts whose scheduled time has arrived.
 * Rows are claimed atomically (FOR UPDATE SKIP LOCKED), so overlapping runs
 * can never publish the same schedule twice.
 */
export async function runPublishDue(ctx: PipelineCtx) {
  const run = await RunLogger.start(ctx, "publish");
  const admin = createAdminClient();

  // Release stale locks (a run that crashed mid-publish) into needs_attention — never auto-retry them.
  await admin
    .from("publishing_schedule")
    .update({ status: "needs_attention", last_error: "A previous publishing run was interrupted. Check LinkedIn before retrying.", locked_at: null })
    .eq("user_id", ctx.userId)
    .eq("status", "publishing")
    .lt("locked_at", new Date(Date.now() - 15 * 60_000).toISOString());

  const { data: claimed, error } = await admin.rpc("claim_due_schedules", { p_user_id: ctx.userId, p_limit: 3 });
  if (error) {
    run.error(error.message, "Claim due schedules");
    return run.finish({}, { failed: true });
  }
  const repo = supabasePublishRepo(ctx.userId);
  const gateway = linkedInGateway(ctx.userId);
  const results: { scheduleId: string; result: PublishResult }[] = [];
  for (const s of (claimed ?? []) as { id: string; draft_id: string; attempts: number }[]) {
    try {
      results.push({ scheduleId: s.id, result: await publishSchedule(s, { repo, linkedin: gateway }) });
    } catch (e) {
      run.error(e, `Publish schedule ${s.id}`);
      await admin.from("publishing_schedule").update({ status: "needs_attention", last_error: `Unexpected error: ${(e as Error).message}`, locked_at: null }).eq("id", s.id);
    }
  }

  const { data: manualDue } = await admin
    .from("publishing_schedule")
    .select("id, draft_id, scheduled_for")
    .eq("user_id", ctx.userId)
    .eq("status", "scheduled")
    .eq("method", "manual")
    .lte("scheduled_for", new Date().toISOString());

  return run.finish({
    claimed: (claimed ?? []).length,
    published: results.filter((r) => r.result.status === "published").length,
    blocked: results.filter((r) => r.result.status === "blocked").length,
    retryScheduled: results.filter((r) => r.result.status === "retry_scheduled").length,
    needsAttention: results.filter((r) => r.result.status === "needs_attention").length,
    failed: results.filter((r) => r.result.status === "failed").length,
    manualDue: (manualDue ?? []).length,
    results: results.map((r) => ({ scheduleId: r.scheduleId, ...r.result })),
  });
}
