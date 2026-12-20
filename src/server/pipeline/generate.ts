import "server-only";
import { z } from "zod";
import type { AccountRegistryEntry, ContentPillar, Draft, PostFormat, ResearchDossier, Topic, WritingSample } from "@/lib/types";
import { POST_FORMATS } from "@/lib/types";
import { startOfDayInTz } from "@/lib/dates";
import type { VisualCardSpec } from "@/server/services/publishing/card-image";
import { findMentionCandidates, sanitizeHashtags, validateMentions, type MentionCandidate } from "@/server/services/hashtags-mentions";
import { findEditorialPhoto } from "@/server/services/research/editorial-photo";
import {
  buildPostMetadataSystemPrompt,
  buildPostMetadataUserPrompt,
  buildWriterSystemPrompt,
  buildWriterUserPrompt,
  collectDossierCandidateImages,
  sanitizePostBody,
  selectNextCadence,
  type WriterPromptInput,
} from "@/server/services/writing/prompts";
import type { LlmClient } from "@/server/llm/types";
import { selectForDrafting } from "@/server/services/scoring";
import { loadPreferences, loadStyle, maybe, must, RunLogger, type PipelineCtx } from "./context";
import { buildDossier } from "./dossier";
import { approveDraft } from "./editorial";
import { evaluateDraft } from "./evaluate";

const visualCardSchema = z
  .object({
    layout: z.enum(["comparison", "stats", "flow", "cheat_sheet"]).catch("cheat_sheet"),
    eyebrow: z.string().max(120).default(""),
    headline: z.string().max(240).default(""),
    subheadline: z.string().max(320).default(""),
    hero_stat: z
      .object({
        value: z.string().max(60),
        label: z.string().max(240),
      })
      .nullable()
      .optional()
      .catch(null),
    old_way: z
      .object({
        title: z.string().max(140),
        points: z.array(z.string().max(240)).max(5).default([]),
      })
      .nullable()
      .optional()
      .catch(null),
    new_way: z
      .object({
        title: z.string().max(140),
        points: z.array(z.string().max(240)).max(5).default([]),
      })
      .nullable()
      .optional()
      .catch(null),
    items: z
      .array(
        z.object({
          badge: z.string().max(40).default(""),
          title: z.string().max(180).default(""),
          detail: z.string().max(320).default(""),
        }),
      )
      .max(5)
      .default([]),
    footer_takeaway: z.string().max(240).default(""),
  })
  .nullable()
  .optional()
  .catch(null);

export const writerSchema = z.object({
  title: z.string().max(300).default(""),
  format: z.enum(["technical_insight", "research_breakdown", "project_update", "commentary"]).catch("technical_insight"),
  post: z.string().min(100).max(6000),
  source_ids: z.array(z.string()).max(6).default([]),
  selected_image_ref: z.string().max(16).nullable().optional().catch(null),
  image_search_query: z.string().max(80).nullable().optional().catch(null),
  first_comment: z.string().max(500).nullable().optional().catch(null),
  claims: z.array(z.object({ claim: z.string().max(800), source_id: z.string().nullable().optional() })).max(40).default([]),
  hashtags: z.array(z.object({ tag: z.string().max(60), reason: z.string().max(400).default("") })).max(8).default([]),
  mentions: z.array(z.object({ ref: z.string(), reason: z.string().max(400).default("") })).max(6).default([]),
  visual_card: visualCardSchema,
});

const postMetadataSchema = writerSchema.omit({ post: true });

function unwrapPlainPost(raw: string): string {
  let t = raw.trim();
  const fenced = t.match(/^```(?:text|markdown|md)?\s*\n([\s\S]*?)\n```$/i);
  if (fenced) t = fenced[1].trim();
  // Strip accidental trailing "Source:" / "Sources:" block if the writer added one anyway.
  const srcIdx = t.search(/\n\s*Sources?:/i);
  if (srcIdx !== -1) t = t.slice(0, srcIdx).trim();
  return t;
}

/**
 * Two-step draft generation:
 * 1. Plain-text writer call (`purpose: "writer"`) produces only the post prose.
 * 2. Structured JSON metadata call (`purpose: "default"`) derives claims, source_ids,
 *    hashtags, mentions, and visual_card from the finished post and dossier.
 */
export async function runTwoStepWrite(
  llm: LlmClient,
  style: Awaited<ReturnType<typeof loadStyle>>,
  promptInput: WriterPromptInput,
): Promise<{ data: z.infer<typeof writerSchema>; writerModel: string; metadataModel: string }> {
  const system = buildWriterSystemPrompt(style);
  const user = buildWriterUserPrompt(promptInput);
  const written = await llm.complete({
    system,
    messages: [{ role: "user", content: user }],
    temperature: 0.65,
    maxTokens: 1600,
    purpose: "writer",
  });
  const postText = unwrapPlainPost(written.text);

  const metaSystem = buildPostMetadataSystemPrompt();
  const metaUser = buildPostMetadataUserPrompt({
    post: postText,
    topic: promptInput.topic,
    pillar: promptInput.pillar,
    format: promptInput.format,
    dossier: promptInput.dossier,
    personalContext: promptInput.personalContext,
    accounts: promptInput.accounts,
  });
  const { data: meta, model: metadataModel } = await llm.completeJson(
    {
      system: metaSystem,
      messages: [{ role: "user", content: metaUser }],
      temperature: 0.2,
      maxTokens: 2800,
      purpose: "default",
    },
    postMetadataSchema,
  );

  const data = writerSchema.parse({ ...meta, post: postText });
  return { data, writerModel: written.model, metadataModel };
}

function cleanCardText(s: string): string {
  return s.replace(/\s*[—–]\s*/g, " - ").replace(/\s+/g, " ").trim();
}

function sanitizeVisualCard(card: z.infer<typeof visualCardSchema>): VisualCardSpec | null {
  if (!card || (!card.headline.trim() && card.items.length === 0)) return null;
  return {
    layout: card.layout,
    eyebrow: cleanCardText(card.eyebrow),
    headline: cleanCardText(card.headline),
    subheadline: cleanCardText(card.subheadline),
    hero_stat: card.hero_stat?.value
      ? { value: cleanCardText(card.hero_stat.value), label: cleanCardText(card.hero_stat.label) }
      : null,
    old_way: card.old_way?.points?.length
      ? { title: cleanCardText(card.old_way.title), points: card.old_way.points.map(cleanCardText).filter(Boolean) }
      : null,
    new_way: card.new_way?.points?.length
      ? { title: cleanCardText(card.new_way.title), points: card.new_way.points.map(cleanCardText).filter(Boolean) }
      : null,
    items: card.items
      .map((it, idx) => ({
        badge: cleanCardText(it.badge) || `0${idx + 1}`,
        title: cleanCardText(it.title),
        detail: cleanCardText(it.detail),
      }))
      .filter((it) => it.title || it.detail),
    footer_takeaway: cleanCardText(card.footer_takeaway),
  };
}

export interface GenerateOptions {
  format?: PostFormat;
  /** Manual requests may draft topics below the threshold; QA gates still apply. */
  manual?: boolean;
  /** For regeneration of an existing draft. */
  regenerateDraftId?: string;
  instruction?: string;
  /** Allow one automatic revision pass if QA fails on fixable issues. */
  autoRevise?: boolean;
}

async function loadWriterInputs(ctx: PipelineCtx, topic: Topic, dossier: ResearchDossier, excludeDraftId?: string) {
  const [{ data: pillar }, { data: samples }, { data: accounts }, { data: recent }, { data: queued }] = await Promise.all([
    topic.pillar_id
      ? ctx.db.from("content_pillars").select("name, default_hashtags").eq("id", topic.pillar_id).maybeSingle()
      : Promise.resolve({ data: null }),
    ctx.db
      .from("writing_samples")
      .select("content, kind, pillar_id, created_at")
      .eq("user_id", ctx.userId)
      .eq("use_as_reference", true)
      .order("created_at", { ascending: false })
      .limit(30),
    ctx.db.from("account_registry").select("*").eq("user_id", ctx.userId).eq("active", true),
    ctx.db.from("published_posts").select("content").eq("user_id", ctx.userId).order("published_at", { ascending: false }).limit(8),
    ctx.db
      .from("drafts")
      .select("id, content")
      .eq("user_id", ctx.userId)
      .in("status", ["scheduled", "approved"])
      .order("updated_at", { ascending: false })
      .limit(4),
  ]);

  // Prefer same-pillar samples, then approved drafts (they encode learned edits), then recency.
  const ranked = ((samples ?? []) as (WritingSample & { created_at: string })[])
    .map((s) => ({ s, rank: (s.pillar_id && s.pillar_id === topic.pillar_id ? 2 : 0) + (s.kind === "approved_draft" ? 1 : 0) + (s.kind === "linkedin_post" ? 1 : 0) }))
    .sort((a, b) => b.rank - a.rank)
    .slice(0, 4)
    .map((x) => x.s);

  const material = [topic.title, topic.summary, dossier.whats_new, ...dossier.key_findings.map((f) => f.finding), ...dossier.sources.map((s) => `${s.title} ${s.excerpt.slice(0, 4000)}`)].join("\n");
  const candidates = findMentionCandidates((accounts ?? []) as AccountRegistryEntry[], material);
  const refMap = new Map<string, MentionCandidate>(candidates.map((c, i) => [`A${i + 1}`, c]));

  const queuedPosts = ((queued ?? []) as { id: string; content: string }[])
    .filter((d) => d.id !== excludeDraftId)
    .map((d) => d.content);
  const historyTexts = [...queuedPosts, ...((recent ?? []) as { content: string }[]).map((p) => p.content)].slice(0, 8);

  return {
    pillar: pillar as Pick<ContentPillar, "name" | "default_hashtags"> | null,
    samples: ranked,
    totalReferenceSamples: (samples ?? []).length,
    refMap,
    recentPosts: historyTexts,
    recentOpenings: historyTexts.map((c) => c.split("\n").find((l) => l.trim()) ?? "").filter(Boolean),
    recentClosings: historyTexts
      .slice(0, 4)
      .map((c) => c.split(/\n\s*\n/).filter((p) => !/^Sources?:/i.test(p.trim())).pop()?.trim() ?? "")
      .filter(Boolean),
  };
}

/**
 * Stage 4 — Draft generation for one topic (also used for regeneration).
 * Then runs Stage 5 (evaluation), with at most one automatic revision.
 */
export async function generateDraft(ctx: PipelineCtx, topicId: string, opts: GenerateOptions = {}) {
  const style = await loadStyle(ctx);
  let topic = must(await ctx.db.from("topics").select("*").eq("id", topicId).eq("user_id", ctx.userId).single(), "Load topic") as Topic;

  // Ensure a dossier exists (manual generation on a topic not yet researched).
  let dossier = maybe(
    await ctx.db.from("research_dossiers").select("*").eq("topic_id", topic.id).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    "Load dossier",
  ) as ResearchDossier | null;
  if (!dossier) {
    await buildDossier(ctx, topic.id);
    dossier = must(
      await ctx.db.from("research_dossiers").select("*").eq("topic_id", topic.id).order("created_at", { ascending: false }).limit(1).single(),
      "Load dossier",
    ) as ResearchDossier;
    topic = must(await ctx.db.from("topics").select("*").eq("id", topicId).single(), "Reload topic") as Topic;
  }
  if (!opts.manual && !topic.eligible) throw new Error("Topic is not eligible for automatic drafting.");
  if (dossier.key_findings.filter((f) => f.quote_verified).length === 0) {
    throw new Error("The dossier has no verified findings — there is nothing factual to write about. Try re-running research or pick another topic.");
  }

  let existing: Draft | null = null;
  if (opts.regenerateDraftId) {
    existing = must(await ctx.db.from("drafts").select("*").eq("id", opts.regenerateDraftId).eq("user_id", ctx.userId).single(), "Load draft") as Draft;
    if (["approved", "scheduled", "publishing", "published"].includes(existing.status)) {
      throw new Error("This draft is approved or published. Unapprove it before regenerating.");
    }
  }

  const prevTopicStatus = topic.status;
  await ctx.db.from("topics").update({ status: "drafting" }).eq("id", topic.id);

  try {
    const inputs = await loadWriterInputs(ctx, topic, dossier, existing?.id);
    const cadence = selectNextCadence(inputs.recentPosts, style.preferred_formats);
    const format: PostFormat = opts.format ?? cadence.suggestedFormat ?? existing?.format ?? style.preferred_formats[0] ?? "commentary";

    let lastIssues: string[] = [];
    if (existing) {
      const { data: lastEval } = await ctx.db
        .from("editorial_evaluations")
        .select("issues")
        .eq("draft_id", existing.id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      lastIssues = (lastEval?.issues as string[] | undefined) ?? [];
    }

    const write = async (revision?: { previousDraft: string; issues: string[]; instruction?: string }) =>
      runTwoStepWrite(ctx.llm(), style, {
        topic,
        pillar: inputs.pillar,
        format,
        dossier,
        personalContext: style.personal_context,
        samples: inputs.samples,
        accounts: [...inputs.refMap.entries()].map(([ref, c]) => ({ ref, name: c.account.name, entity_type: c.account.entity_type, topics: c.account.topics, reason: c.account.reason })),
        recentOpenings: inputs.recentOpenings,
        recentClosings: inputs.recentClosings,
        cadenceGuidance: cadence.guidance,
        revision,
      });

    const { data: out, writerModel, metadataModel } = await write(
      existing ? { previousDraft: existing.content, issues: lastIssues.slice(0, 15), instruction: opts.instruction } : opts.instruction ? { previousDraft: "", issues: [], instruction: opts.instruction } : undefined,
    );

    const hasPersonalContext = style.personal_context.trim().length > 0;
    const persisted = await persistDraft(ctx, {
      topic,
      dossier,
      out,
      writerModel,
      metadataModel,
      format,
      cadenceId: cadence.id,
      existing,
      refMap: inputs.refMap,
      pillarHashtags: inputs.pillar?.default_hashtags ?? [],
      manual: !!opts.manual,
      hadPersonalContext: hasPersonalContext,
      referenceSampleCount: inputs.totalReferenceSamples,
    });
    let evaluation = await evaluateDraft(ctx, persisted.id);

    // One automatic revision for fixable failures (never for missing evidence).
    const fixable = evaluation.gate_failures.every((g) => ["unsupported_claims", "rule_block", "below_threshold", "mere_summary", "fabricated_experience", "low_factual_support"].includes(g));
    if (!evaluation.passed && (opts.autoRevise ?? true) && fixable) {
      const current = must(await ctx.db.from("drafts").select("*").eq("id", persisted.id).single(), "Reload draft") as Draft;
      const { data: revised, writerModel: rwModel, metadataModel: rmModel } = await write({ previousDraft: current.content, issues: evaluation.issues.slice(0, 15) });
      await persistDraft(ctx, {
        topic,
        dossier,
        out: revised,
        writerModel: rwModel,
        metadataModel: rmModel,
        format,
        cadenceId: cadence.id,
        existing: current,
        refMap: inputs.refMap,
        pillarHashtags: inputs.pillar?.default_hashtags ?? [],
        manual: !!opts.manual,
        hadPersonalContext: hasPersonalContext,
        referenceSampleCount: inputs.totalReferenceSamples,
        origin: "auto_revision",
      });
      evaluation = await evaluateDraft(ctx, persisted.id);
    }

    await ctx.db.from("topics").update({ status: "drafted" }).eq("id", topic.id);
    if (existing) {
      await ctx.db.from("feedback_events").insert({ user_id: ctx.userId, kind: "draft_regenerated", draft_id: existing.id, topic_id: topic.id, reason: opts.instruction ?? null });
    }
    return { draftId: persisted.id, passed: evaluation.passed, score: evaluation.overall_score, gateFailures: evaluation.gate_failures };
  } catch (e) {
    await ctx.db.from("topics").update({ status: prevTopicStatus }).eq("id", topic.id);
    throw e;
  }
}

async function persistDraft(
  ctx: PipelineCtx,
  p: {
    topic: Topic;
    dossier: ResearchDossier;
    out: z.infer<typeof writerSchema>;
    writerModel: string;
    metadataModel: string;
    format: PostFormat;
    cadenceId: string;
    existing: Draft | null;
    refMap: Map<string, MentionCandidate>;
    pillarHashtags: string[];
    manual: boolean;
    hadPersonalContext: boolean;
    referenceSampleCount: number;
    origin?: "generated" | "regenerated" | "auto_revision";
  },
): Promise<{ id: string }> {
  const fetched = p.dossier.sources.filter((s) => s.fetched && s.kind !== "discussion");
  const chosen = p.out.source_ids.map((id) => fetched.find((s) => s.id === id)).filter((s): s is NonNullable<typeof s> => !!s);
  const links = (chosen.length ? chosen : fetched.slice(0, 1)).slice(0, 3).map((s) => ({ url: s.url, title: s.title }));
  const body = sanitizePostBody(p.out.post);
  // Do not tack a trailing "Source: ..." footer onto every post; provenance stays in draft.source_links.
  const content = body;
  const format = POST_FORMATS.some((f) => f.value === p.out.format) ? p.out.format : p.format;
  const visualCard = sanitizeVisualCard(p.out.visual_card);

  const candidateImages = collectDossierCandidateImages(p.dossier);
  const refMatch = p.out.selected_image_ref
    ? candidateImages.find((im) => im.ref.toUpperCase() === p.out.selected_image_ref!.trim().toUpperCase())
    : undefined;
  // When the model didn't explicitly return a ref, prefer an authentic primary-source figure/photo if available.
  const autoPicked =
    p.out.selected_image_ref === null
      ? null
      : refMatch ?? candidateImages.find((im) => im.sourceId === "S1" && im.kind === "figure") ?? candidateImages.find((im) => im.sourceId === "S1") ?? null;

  const keepManualExisting = p.existing?.image_url && p.existing?.generation_meta?.image_origin === "manual";
  let editorialPhoto = null;
  if (!keepManualExisting && !autoPicked) {
    try {
      editorialPhoto = await findEditorialPhoto(p.out.image_search_query || p.topic.title);
    } catch {
      editorialPhoto = null;
    }
  }
  const chosenImage = autoPicked ?? editorialPhoto;
  const imageUrl = keepManualExisting ? p.existing!.image_url : chosenImage?.url ?? null;
  const imageAlt = keepManualExisting
    ? p.existing!.image_alt
    : (chosenImage?.alt?.trim() || p.out.title || p.topic.title).slice(0, 120);

  const meta = {
    model: p.writerModel,
    writer_model: p.writerModel,
    metadata_model: p.metadataModel,
    requested_format: p.format,
    cadence_id: p.cadenceId,
    manual_request: p.manual,
    topic_score: p.topic.total_score,
    topic_eligible: p.topic.eligible,
    had_personal_context: p.hadPersonalContext,
    reference_sample_count: p.referenceSampleCount,
    missing_voice_data: !p.hadPersonalContext || p.referenceSampleCount < 5,
    image_origin: keepManualExisting ? "manual" : autoPicked ? "primary_source" : editorialPhoto ? "editorial_photo" : "fallback_poster",
    image_dimensions: chosenImage?.width && chosenImage?.height ? `${chosenImage.width}x${chosenImage.height}` : undefined,
    image_search_query: p.out.image_search_query ?? undefined,
    first_comment: p.out.first_comment ? sanitizePostBody(p.out.first_comment).slice(0, 400) : undefined,
    visual_card: visualCard,
  };

  let draftId: string;
  let version: number;
  const origin = p.origin ?? (p.existing ? "regenerated" : "generated");
  if (p.existing) {
    version = p.existing.version + 1;
    draftId = p.existing.id;
    must(
      await ctx.db
        .from("drafts")
        .update({ content, title: p.out.title || p.existing.title, format, source_links: links, claims: p.out.claims, image_url: imageUrl, image_alt: imageAlt, version, status: "pending_review", qa_passed: false, quality_score: null, generation_meta: { ...p.existing.generation_meta, ...meta } })
        .eq("id", draftId)
        .select("id")
        .single(),
      "Update draft",
    );
  } else {
    version = 1;
    const ins = must(
      await ctx.db
        .from("drafts")
        .insert({
          user_id: ctx.userId,
          topic_id: p.topic.id,
          dossier_id: p.dossier.id,
          pillar_id: p.topic.pillar_id,
          format,
          title: p.out.title || p.topic.title,
          content,
          generated_content: content,
          image_url: imageUrl,
          image_alt: imageAlt,
          source_links: links,
          claims: p.out.claims,
          status: "pending_review",
          version,
          generation_meta: meta,
        })
        .select("id")
        .single(),
      "Insert draft",
    ) as { id: string };
    draftId = ins.id;
  }

  await ctx.db.from("draft_revisions").insert({ user_id: ctx.userId, draft_id: draftId, version, content, origin });

  // Hashtags: replace suggestions for this draft.
  const tags = sanitizeHashtags(p.out.hashtags, p.pillarHashtags);
  await ctx.db.from("hashtag_suggestions").delete().eq("draft_id", draftId);
  if (tags.length) {
    await ctx.db.from("hashtag_suggestions").insert(tags.map((t) => ({ user_id: ctx.userId, draft_id: draftId, tag: t.tag, reason: t.reason, accepted: true })));
  }

  // Mentions: only validated registry accounts. Accepted by default only if linkable & named in the post.
  const mentions = validateMentions(p.out.mentions, p.refMap, body);
  await ctx.db.from("mention_suggestions").delete().eq("draft_id", draftId);
  if (mentions.length) {
    await ctx.db.from("mention_suggestions").insert(
      mentions.map((m) => ({ user_id: ctx.userId, draft_id: draftId, account_id: m.accountId, reason: m.reason, evidence: m.evidence, accepted: false })),
    );
  }
  return { id: draftId };
}

// Only soft score/style gates may be auto-approved in full autopilot; hard factual/safety/duplicate gates remain blocking.
const AUTOPILOT_SOFT_GATES = new Set(["below_threshold", "mere_summary"]);

async function canAutopilotOverrideSoftQa(db: PipelineCtx["db"], draftId: string): Promise<boolean> {
  const { data: ev } = await db
    .from("editorial_evaluations")
    .select("passed, gate_failures")
    .eq("draft_id", draftId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!ev) return false;
  if (ev.passed) return true;
  const failures = Array.isArray(ev.gate_failures) ? (ev.gate_failures as string[]) : [];
  return failures.length > 0 && failures.every((g) => AUTOPILOT_SOFT_GATES.has(g));
}

/**
 * Stage 4 (batch) — drafts today's best eligible topics, within editorial limits.
 * Returning zero drafts is a normal, healthy outcome.
 */
export async function runGeneration(ctx: PipelineCtx) {
  const run = await RunLogger.start(ctx, "generate");
  const prefs = await loadPreferences(ctx);
  const startOfDay = startOfDayInTz(new Date(), prefs.timezone);

  const freshCutoff = new Date(Date.now() - prefs.topic_max_age_days * 86_400_000).toISOString();
  const [{ data: eligible }, { count: todayCount }, { count: pendingCount }, { count: scheduledCount }, { data: pillars }, { data: published }] = await Promise.all([
    ctx.db
      .from("topics")
      .select("id, title, total_score, pillar_id, published_at, score_breakdown")
      .eq("user_id", ctx.userId)
      .eq("status", "dossier_ready")
      .eq("eligible", true)
      .gte("discovered_at", freshCutoff)
      .gte("total_score", prefs.eligibility_threshold)
      .order("total_score", { ascending: false })
      .limit(20),
    ctx.db.from("drafts").select("id", { count: "exact", head: true }).eq("user_id", ctx.userId).gte("created_at", startOfDay.toISOString()),
    ctx.db.from("drafts").select("id", { count: "exact", head: true }).eq("user_id", ctx.userId).eq("status", "pending_review"),
    ctx.db.from("publishing_schedule").select("id", { count: "exact", head: true }).eq("user_id", ctx.userId).in("status", ["scheduled", "publishing"]),
    ctx.db.from("content_pillars").select("id, target_share").eq("user_id", ctx.userId).eq("active", true),
    ctx.db.from("published_posts").select("pillar_id").eq("user_id", ctx.userId).gte("published_at", new Date(Date.now() - 90 * 86_400_000).toISOString()),
  ]);

  const total = (published ?? []).length || 1;
  const gap: Record<string, number> = {};
  for (const p of pillars ?? []) {
    const share = (published ?? []).filter((x) => x.pillar_id === p.id).length / total;
    gap[p.id as string] = Number(p.target_share) - share;
  }

  // In full autopilot, keep at most 2 upcoming scheduled posts queued so every weekday post reflects fresh 24-72h news instead of a week-old backlog.
  const autopilotMaxScheduled = 2;
  const effectivePending = prefs.require_human_approval ? (pendingCount ?? 0) : (scheduledCount ?? 0);
  const effectiveMaxPending = prefs.require_human_approval ? prefs.max_pending_drafts : autopilotMaxScheduled;
  const effectiveDailyCap = !prefs.require_human_approval && (scheduledCount ?? 0) >= 1 ? Math.min(1, prefs.max_drafts_per_day) : prefs.max_drafts_per_day;

  // Favor breaking 24-48h high-discussion tech stories when selecting among eligible topics.
  const nowMs = Date.now();
  const scoredEligible = ((eligible ?? []) as { id: string; title: string; total_score: number | null; pillar_id: string | null; published_at?: string | null; score_breakdown?: { dimensions?: { discussion_potential?: number }; signals?: { trending_signal?: number } } }[]).map((t) => {
    const ageHours = t.published_at ? (nowMs - new Date(t.published_at).getTime()) / 3_600_000 : 72;
    const disc = t.score_breakdown?.dimensions?.discussion_potential ?? 0;
    const trend = t.score_breakdown?.signals?.trending_signal ?? 0;
    const freshnessBonus = ageHours >= 0 && ageHours <= 36 ? 3.5 : ageHours <= 60 ? 1.5 : 0;
    const trendBonus = (disc >= 85 ? 2.5 : 0) + Math.min(3, trend * 0.04);
    return {
      ...t,
      total_score: (t.total_score ?? 0) + freshnessBonus + trendBonus,
    };
  });

  const selected = selectForDrafting(scoredEligible, {
    maxDraftsPerDay: effectiveDailyCap,
    draftsCreatedToday: todayCount ?? 0,
    pendingDrafts: effectivePending,
    maxPendingDrafts: effectiveMaxPending,
    pillarShareGap: gap,
  });

  let passed = 0;
  let failed = 0;
  let autoScheduled = 0;
  let softAutoScheduled = 0;
  let swept = 0;

  // In full autopilot, also sweep any recent pending_review / qa_failed drafts that passed QA or only hit soft style gates.
  if (!prefs.require_human_approval) {
    const threeDaysAgo = new Date(Date.now() - 3 * 86_400_000).toISOString();
    const { data: waiting } = await ctx.db
      .from("drafts")
      .select("id, qa_passed")
      .eq("user_id", ctx.userId)
      .in("status", ["pending_review", "qa_failed"])
      .gte("created_at", threeDaysAgo)
      .order("created_at", { ascending: true })
      .limit(3);
    for (const w of waiting ?? []) {
      try {
        const qaPassed = w.qa_passed === true;
        if (!qaPassed && !(await canAutopilotOverrideSoftQa(ctx.db, w.id as string))) continue;
        await approveDraft(ctx, w.id as string, { acknowledgeQa: !qaPassed });
        swept++;
      } catch (e) {
        run.error(e, `Auto-schedule waiting draft ${w.id}`);
      }
    }
  }

  for (const t of selected) {
    try {
      const r = await generateDraft(ctx, t.id, { autoRevise: true });
      if (r.passed) {
        passed++;
        if (!prefs.require_human_approval) {
          await approveDraft(ctx, r.draftId);
          autoScheduled++;
        }
      } else if (!prefs.require_human_approval && (await canAutopilotOverrideSoftQa(ctx.db, r.draftId))) {
        await approveDraft(ctx, r.draftId, { acknowledgeQa: true });
        softAutoScheduled++;
        autoScheduled++;
      } else {
        failed++;
      }
    } catch (e) {
      run.error(e, `Generate "${t.title.slice(0, 60)}"`);
    }
  }
  return run.finish({
    eligibleTopics: (eligible ?? []).length,
    selected: selected.length,
    draftsReadyForReview: passed - (autoScheduled - softAutoScheduled),
    autoScheduled: autoScheduled + swept,
    softAutoScheduled,
    heldBackByQA: failed,
    note: selected.length === 0 ? "No topic met the bar today — that's fine." : undefined,
  });
}

/** Re-evaluates drafts (e.g. after edits) in batch. */
export async function runEvaluation(ctx: PipelineCtx, opts: { draftIds?: string[] } = {}) {
  const run = await RunLogger.start(ctx, "evaluate");
  const prefs = await loadPreferences(ctx);
  let q = ctx.db.from("drafts").select("id").eq("user_id", ctx.userId).in("status", ["pending_review", "qa_failed"]).is("quality_score", null);
  if (opts.draftIds?.length) q = ctx.db.from("drafts").select("id").eq("user_id", ctx.userId).in("id", opts.draftIds);
  const drafts = must(await q.limit(5), "Load drafts") as { id: string }[];
  let passed = 0;
  let autoScheduled = 0;
  for (const d of drafts) {
    try {
      const r = await evaluateDraft(ctx, d.id);
      if (r.passed) {
        passed++;
        if (!prefs.require_human_approval) {
          try {
            await approveDraft(ctx, d.id);
            autoScheduled++;
          } catch (e) {
            run.error(e, `Auto-schedule evaluated draft ${d.id}`);
          }
        }
      }
    } catch (e) {
      run.error(e, `Evaluate ${d.id}`);
    }
  }
  return run.finish({ evaluated: drafts.length, passed, autoScheduled });
}
