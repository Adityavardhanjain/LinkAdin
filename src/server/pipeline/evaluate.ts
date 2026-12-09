import "server-only";
import type { DraftClaim, EditorialEvaluation, ResearchDossier, StyleProfile } from "@/lib/types";
import { truncate } from "@/lib/text";
import { findSimilarPublished } from "@/server/services/dedup";
import { aggregateEvaluation, EVALUATOR_SYSTEM, llmEvaluationSchema } from "@/server/services/verification/evaluate";
import { runRuleChecks } from "@/server/services/verification/rules";
import { loadPreferences, loadStyle, maybe, must, type PipelineCtx } from "./context";

/**
 * Stage 5 — Editorial quality evaluation.
 * Deterministic rules + an independent LLM review (separate prompt, low temperature,
 * optionally a different model via LLM_MODEL_EVALUATOR) → score + hard gates.
 */
export async function evaluateDraft(ctx: PipelineCtx, draftId: string): Promise<EditorialEvaluation & { passed: boolean }> {
  const prefs = await loadPreferences(ctx);
  const style = await loadStyle(ctx);
  const draft = must(await ctx.db.from("drafts").select("*").eq("id", draftId).eq("user_id", ctx.userId).single(), "Load draft");
  const dossier = draft.dossier_id
    ? (maybe(await ctx.db.from("research_dossiers").select("*").eq("id", draft.dossier_id).maybeSingle(), "Load dossier") as ResearchDossier | null)
    : null;
  const topic = draft.topic_id
    ? maybe(await ctx.db.from("topics").select("user_notes, title").eq("id", draft.topic_id).maybeSingle(), "Load topic")
    : null;

  const { data: published } = await ctx.db
    .from("published_posts")
    .select("id, content")
    .eq("user_id", ctx.userId)
    .order("published_at", { ascending: false })
    .limit(60);
  const recent = (published ?? []) as { id: string; content: string }[];
  const authorContext = [style.personal_context, topic?.user_notes ?? ""].filter((s) => s && s.trim()).join("\n");

  const rules = runRuleChecks(draft.content, {
    style,
    allowedUrls: (dossier?.sources ?? []).filter((s) => s.fetched).map((s) => s.url),
    authorContext,
    recentConclusions: recent.slice(0, 15).map((p) => p.content.split(/\n\s*\n/).filter((x) => !/^Sources?:/.test(x.trim())).pop() ?? ""),
    recentPosts: recent.slice(0, 8).map((p) => p.content),
  });
  const similarPublished = findSimilarPublished(draft.content, recent);

  const { data: samples } = await ctx.db
    .from("writing_samples")
    .select("content")
    .eq("user_id", ctx.userId)
    .eq("use_as_reference", true)
    .order("created_at", { ascending: false })
    .limit(2);

  const userMsg = buildEvaluatorInput({
    post: draft.content,
    claims: draft.claims as DraftClaim[],
    dossier,
    style,
    samples: (samples ?? []).map((s) => s.content as string),
    authorContext,
    recentPosts: recent.slice(0, 5).map((p) => p.content),
  });

  const { data: llm, model } = await ctx.llm().completeJson(
    { system: EVALUATOR_SYSTEM, messages: [{ role: "user", content: userMsg }], temperature: 0, maxTokens: 4000, purpose: "evaluator" },
    llmEvaluationSchema,
  );

  const agg = aggregateEvaluation({ llm, rules, threshold: prefs.eligibility_threshold, similarPublished });

  const row = {
    user_id: ctx.userId,
    draft_id: draft.id,
    draft_version: draft.version,
    overall_score: agg.overall,
    breakdown: agg.breakdown,
    claim_checks: agg.claimChecks,
    rule_findings: rules,
    issues: [...agg.issues, ...llm.suggested_fixes.map((f) => `Suggested fix: ${f}`)].slice(0, 40),
    gate_failures: agg.gateFailures,
    passed: agg.passed,
    model,
  };
  const saved = must(await ctx.db.from("editorial_evaluations").insert(row).select("*").single(), "Save evaluation") as EditorialEvaluation;

  // Only move between review states; never touch approved/scheduled/published drafts.
  if (draft.status === "pending_review" || draft.status === "qa_failed") {
    await ctx.db
      .from("drafts")
      .update({ quality_score: agg.overall, qa_passed: agg.passed, status: agg.passed ? "pending_review" : "qa_failed" })
      .eq("id", draft.id);
  } else {
    await ctx.db.from("drafts").update({ quality_score: agg.overall, qa_passed: agg.passed }).eq("id", draft.id);
  }
  return { ...saved, passed: agg.passed };
}

function buildEvaluatorInput(i: {
  post: string;
  claims: DraftClaim[];
  dossier: ResearchDossier | null;
  style: StyleProfile;
  samples: string[];
  authorContext: string;
  recentPosts: string[];
}): string {
  const sources = (i.dossier?.sources ?? [])
    .filter((s) => s.fetched)
    .map((s) => `[${s.id}] (${s.kind}) ${s.title}\nURL: ${s.url}\n${truncate(s.excerpt, s.id === "S1" ? 9000 : 4000)}`)
    .join("\n\n---\n\n");
  const findings = (i.dossier?.key_findings ?? [])
    .map((f) => `- [${f.quote_verified ? "VERIFIED" : "UNVERIFIED"}] (${f.source_id}) ${f.finding}`)
    .join("\n");
  return `POST UNDER REVIEW
"""
${i.post}
"""

WRITER'S DECLARED CLAIMS
${i.claims.map((c) => `- (${c.source_id ?? "?"}) ${c.claim}`).join("\n") || "(none declared — extract them yourself)"}

AUTHOR CONTEXT (the only personal facts the author has supplied)
${i.authorContext || "(none)"}

AUTHOR VOICE
${i.style.voice_description}
Avoid: ${i.style.avoid_phrases.slice(0, 40).join(" · ")}

AUTHOR SAMPLES
${i.samples.map((s, n) => `--- ${n + 1} ---\n${truncate(s, 1200)}`).join("\n") || "(none)"}

AUTHOR'S RECENT POSTS (for originality/repetition)
${i.recentPosts.map((p, n) => `--- ${n + 1} ---\n${truncate(p, 600)}`).join("\n") || "(none)"}

DOSSIER — VERIFIED FINDINGS
${findings || "(none)"}

DOSSIER — CLAIMS REQUIRING ATTENTION
${(i.dossier?.claims_requiring_attention ?? []).map((c) => `- ${c.claim}: ${c.reason}`).join("\n") || "(none)"}

SOURCE EXCERPTS (ground truth for fact-checking)
${sources || "(no sources — every factual claim is unsupported)"}`;
}
