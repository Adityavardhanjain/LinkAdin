import "server-only";
import { z } from "zod";
import type { AccountRegistryEntry, ContentPillar, Draft, PostFormat, ResearchDossier, Topic, WritingSample } from "@/lib/types";
import { POST_FORMATS } from "@/lib/types";
import { startOfDayInTz } from "@/lib/dates";
import { findMentionCandidates, sanitizeHashtags, validateMentions, type MentionCandidate } from "@/server/services/hashtags-mentions";
import { appendSources, buildWriterSystemPrompt, buildWriterUserPrompt, sanitizePostBody } from "@/server/services/writing/prompts";
import { selectForDrafting } from "@/server/services/scoring";
import { loadPreferences, loadStyle, maybe, must, RunLogger, type PipelineCtx } from "./context";
import { buildDossier } from "./dossier";
import { approveDraft } from "./editorial";
import { evaluateDraft } from "./evaluate";

const writerSchema = z.object({
  title: z.string().max(300).default(""),
  format: z.enum(["technical_insight", "research_breakdown", "project_update", "commentary"]).catch("technical_insight"),
  post: z.string().min(100).max(6000),
  source_ids: z.array(z.string()).max(6).default([]),
  claims: z.array(z.object({ claim: z.string().max(800), source_id: z.string().nullable().optional() })).max(40).default([]),
  hashtags: z.array(z.object({ tag: z.string().max(60), reason: z.string().max(400).default("") })).max(8).default([]),
  mentions: z.array(z.object({ ref: z.string(), reason: z.string().max(400).default("") })).max(6).default([]),
});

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

async function loadWriterInputs(ctx: PipelineCtx, topic: Topic, dossier: ResearchDossier) {
  const [{ data: pillar }, { data: samples }, { data: accounts }, { data: recent }] = await Promise.all([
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

  return {
    pillar: pillar as Pick<ContentPillar, "name" | "default_hashtags"> | null,
    samples: ranked,
    refMap,
    recentOpenings: ((recent ?? []) as { content: string }[]).map((p) => p.content.split("\n").find((l) => l.trim()) ?? ""),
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
    const inputs = await loadWriterInputs(ctx, topic, dossier);
    const format: PostFormat = opts.format ?? existing?.format ?? style.preferred_formats[0] ?? "technical_insight";
    const system = buildWriterSystemPrompt(style);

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

    const write = async (revision?: { previousDraft: string; issues: string[]; instruction?: string }) => {
      const user = buildWriterUserPrompt({
        topic,
        pillar: inputs.pillar,
        format,
        dossier,
        personalContext: style.personal_context,
        samples: inputs.samples,
        accounts: [...inputs.refMap.entries()].map(([ref, c]) => ({ ref, name: c.account.name, entity_type: c.account.entity_type, topics: c.account.topics, reason: c.account.reason })),
        recentOpenings: inputs.recentOpenings,
        revision,
      });
      return ctx.llm().completeJson({ system, messages: [{ role: "user", content: user }], temperature: 0.7, maxTokens: 3000, purpose: "writer" }, writerSchema);
    };

    const { data: out, model } = await write(
      existing ? { previousDraft: existing.content, issues: lastIssues.slice(0, 15), instruction: opts.instruction } : opts.instruction ? { previousDraft: "", issues: [], instruction: opts.instruction } : undefined,
    );

    const persisted = await persistDraft(ctx, { topic, dossier, out, model, format, existing, refMap: inputs.refMap, pillarHashtags: inputs.pillar?.default_hashtags ?? [], manual: !!opts.manual });
    let evaluation = await evaluateDraft(ctx, persisted.id);

    // One automatic revision for fixable failures (never for missing evidence).
    const fixable = evaluation.gate_failures.every((g) => ["unsupported_claims", "rule_block", "below_threshold", "mere_summary", "fabricated_experience", "low_factual_support"].includes(g));
    if (!evaluation.passed && (opts.autoRevise ?? true) && fixable) {
      const current = must(await ctx.db.from("drafts").select("*").eq("id", persisted.id).single(), "Reload draft") as Draft;
      const { data: revised, model: m2 } = await write({ previousDraft: current.content, issues: evaluation.issues.slice(0, 15) });
      await persistDraft(ctx, { topic, dossier, out: revised, model: m2, format, existing: current, refMap: inputs.refMap, pillarHashtags: inputs.pillar?.default_hashtags ?? [], manual: !!opts.manual, origin: "auto_revision" });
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
    model: string;
    format: PostFormat;
    existing: Draft | null;
    refMap: Map<string, MentionCandidate>;
    pillarHashtags: string[];
    manual: boolean;
    origin?: "generated" | "regenerated" | "auto_revision";
  },
): Promise<{ id: string }> {
  const fetched = p.dossier.sources.filter((s) => s.fetched && s.kind !== "discussion");
  const chosen = p.out.source_ids.map((id) => fetched.find((s) => s.id === id)).filter((s): s is NonNullable<typeof s> => !!s);
  const links = (chosen.length ? chosen : fetched.slice(0, 1)).slice(0, 3).map((s) => ({ url: s.url, title: s.title }));
  const body = sanitizePostBody(p.out.post);
  const content = appendSources(body, links);
  const format = POST_FORMATS.some((f) => f.value === p.out.format) ? p.out.format : p.format;
  const meta = {
    model: p.model,
    requested_format: p.format,
    manual_request: p.manual,
    topic_score: p.topic.total_score,
    topic_eligible: p.topic.eligible,
  };

  const imgSource = fetched.find((s) => s.image_url);
  const imageUrl = p.existing?.image_url ?? imgSource?.image_url ?? null;
  const imageAlt = p.existing?.image_alt ?? imgSource?.image_alt ?? (imageUrl ? p.topic.title.slice(0, 120) : null);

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
      .select("id, title, total_score, pillar_id")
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

  const selected = selectForDrafting((eligible ?? []) as { id: string; title: string; total_score: number | null; pillar_id: string | null }[], {
    maxDraftsPerDay: effectiveDailyCap,
    draftsCreatedToday: todayCount ?? 0,
    pendingDrafts: effectivePending,
    maxPendingDrafts: effectiveMaxPending,
    pillarShareGap: gap,
  });

  let passed = 0;
  let failed = 0;
  let autoScheduled = 0;
  let swept = 0;

  // In full autopilot, also sweep any previously-created QA-passing drafts still waiting in pending_review.
  if (!prefs.require_human_approval) {
    const { data: waiting } = await ctx.db
      .from("drafts")
      .select("id")
      .eq("user_id", ctx.userId)
      .eq("status", "pending_review")
      .eq("qa_passed", true)
      .order("created_at", { ascending: true })
      .limit(5);
    for (const w of waiting ?? []) {
      try {
        await approveDraft(ctx, w.id as string);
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
    draftsReadyForReview: passed - autoScheduled,
    autoScheduled: autoScheduled + swept,
    heldBackByQA: failed,
    note: selected.length === 0 ? "No topic met the bar today — that's fine." : undefined,
  });
}

/** Re-evaluates drafts (e.g. after edits) in batch. */
export async function runEvaluation(ctx: PipelineCtx, opts: { draftIds?: string[] } = {}) {
  const run = await RunLogger.start(ctx, "evaluate");
  let q = ctx.db.from("drafts").select("id").eq("user_id", ctx.userId).in("status", ["pending_review", "qa_failed"]).is("quality_score", null);
  if (opts.draftIds?.length) q = ctx.db.from("drafts").select("id").eq("user_id", ctx.userId).in("id", opts.draftIds);
  const drafts = must(await q.limit(5), "Load drafts") as { id: string }[];
  let passed = 0;
  for (const d of drafts) {
    try {
      const r = await evaluateDraft(ctx, d.id);
      if (r.passed) passed++;
    } catch (e) {
      run.error(e, `Evaluate ${d.id}`);
    }
  }
  return run.finish({ evaluated: drafts.length, passed });
}
