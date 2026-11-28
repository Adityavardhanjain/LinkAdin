import "server-only";
import { z } from "zod";
import type { LearnedRule, StyleProfile, SuggestedAvoidPhrase } from "@/lib/types";
import { truncate } from "@/lib/text";
import { aggregateRemovedPhrases, type EditDiff } from "@/server/services/writing/edit-diff";
import { loadStyle, RunLogger, type PipelineCtx } from "./context";

const rulesSchema = z.object({
  rules: z.array(z.object({ rule: z.string().min(5).max(300), evidence_count: z.number().int().min(1).max(100) })).max(15),
});

const LEARN_SYSTEM = `You analyse how an author edits AI-generated drafts of their LinkedIn posts, to learn their preferences.
You get pairs of GENERATED and APPROVED text plus a list of the current learned rules.
Produce an updated list of at most 12 concise, actionable writing rules (imperative, ≤ 25 words each) that capture CONSISTENT patterns in the edits — e.g. "Cut the first sentence if it only sets up the topic", "Replace 'significant' with the actual number".
- Only include patterns supported by at least 2 edits (evidence_count = how many edits show it), or by an existing rule that is not contradicted.
- Drop existing rules that the recent edits contradict.
- Do not invent preferences. Do not include rules about facts or topics — only style, structure and wording.
Return JSON: {"rules":[{"rule","evidence_count"}]}`;

/**
 * Learns from the difference between generated and approved drafts.
 * - Deterministic: phrases the author removed ≥2 times become avoid-list suggestions.
 * - LLM: distils recurring edit patterns into short rules injected into the writer prompt.
 * The author can review/disable every learned rule in the Writing Profile.
 */
export async function learnFromEdits(ctx: PipelineCtx) {
  const run = await RunLogger.start(ctx, "learn");
  const style = await loadStyle(ctx);
  const { data: events } = await ctx.db
    .from("feedback_events")
    .select("draft_id, details, created_at")
    .eq("user_id", ctx.userId)
    .eq("kind", "draft_approved")
    .order("created_at", { ascending: false })
    .limit(40);

  const edited = (events ?? []).filter((e) => (e.details as { diff?: EditDiff })?.diff?.changed);
  const diffs = edited.map((e) => (e.details as { diff: EditDiff }).diff);
  const suggestions: SuggestedAvoidPhrase[] = aggregateRemovedPhrases(diffs, style.avoid_phrases);

  let rules: LearnedRule[] = style.learned_rules;
  if (edited.length >= 2) {
    const pairs = edited.slice(0, 10).map((e) => {
      const d = e.details as { generated?: string; approved?: string };
      return { generated: d.generated ?? "", approved: d.approved ?? "" };
    }).filter((p) => p.generated && p.approved);
    if (pairs.length >= 2) {
      try {
        const user = `CURRENT RULES\n${style.learned_rules.filter((r) => r.active).map((r) => `- ${r.rule} (evidence ${r.evidence_count})`).join("\n") || "(none)"}\n\n${pairs
          .map((p, i) => `=== EDIT ${i + 1} ===\nGENERATED:\n${truncate(p.generated, 2200)}\n\nAPPROVED:\n${truncate(p.approved, 2200)}`)
          .join("\n\n")}`;
        const { data } = await ctx.llm().completeJson({ system: LEARN_SYSTEM, messages: [{ role: "user", content: user }], temperature: 0.2, maxTokens: 1500 }, rulesSchema);
        const now = new Date().toISOString();
        const disabled = new Set(style.learned_rules.filter((r) => !r.active).map((r) => r.rule.toLowerCase()));
        rules = [
          ...data.rules.filter((r) => !disabled.has(r.rule.toLowerCase())).map((r) => ({ rule: r.rule, evidence_count: r.evidence_count, created_at: now, active: true })),
          // Keep rules the user explicitly disabled so they are not re-learned.
          ...style.learned_rules.filter((r) => !r.active),
        ];
      } catch (e) {
        run.error(e, "Rule distillation");
      }
    }
  }

  const update: Partial<StyleProfile> = { suggested_avoid_phrases: suggestions, learned_rules: rules, version: style.version + 1 };
  await ctx.db.from("style_profiles").update(update).eq("user_id", ctx.userId);
  await ctx.db.from("feedback_events").insert({ user_id: ctx.userId, kind: "rules_learned", details: { rules: rules.length, suggestions: suggestions.length, edits_considered: edited.length } });
  return run.finish({ editsConsidered: edited.length, rules: rules.filter((r) => r.active).length, avoidSuggestions: suggestions.length });
}
