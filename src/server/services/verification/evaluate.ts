import { z } from "zod";
import type { ClaimCheck, EvaluationBreakdown, RuleFinding } from "@/lib/types";

/**
 * Aggregates the LLM editorial review with deterministic rule findings into a
 * single quality score and a set of hard gates. Pure — unit tested.
 *
 * Factual gates are evaluated independently of the score: no amount of
 * style/originality/discussion quality can compensate for an unsupported claim.
 */

export const llmEvaluationSchema = z.object({
  claim_checks: z
    .array(
      z.object({
        claim: z.string().max(800),
        verdict: z.enum(["supported", "partially_supported", "unsupported", "contradicted", "opinion"]),
        source_id: z.string().nullable().optional(),
        note: z.string().max(800).default(""),
      }),
    )
    .max(40),
  scores: z.object({
    factual_support: z.number().min(0).max(100),
    interpretation: z.number().min(0).max(100),
    value_add: z.number().min(0).max(100),
    style_match: z.number().min(0).max(100),
    originality: z.number().min(0).max(100),
    clarity: z.number().min(0).max(100),
  }),
  fabricated_experience: z.object({ present: z.boolean(), excerpts: z.array(z.string().max(300)).max(10).default([]) }),
  sensitive_information: z.object({ present: z.boolean(), excerpts: z.array(z.string().max(300)).max(10).default([]) }),
  is_mere_summary: z.boolean(),
  issues: z.array(z.string().max(500)).max(20),
  suggested_fixes: z.array(z.string().max(500)).max(20).default([]),
});

export type LlmEvaluation = z.infer<typeof llmEvaluationSchema>;

export const EVAL_WEIGHTS: EvaluationBreakdown = {
  factual_support: 0.3,
  interpretation: 0.15,
  value_add: 0.2,
  style_match: 0.15,
  originality: 0.1,
  clarity: 0.1,
};

export const QA_GATE_LABELS: Record<string, string> = {
  unsupported_claims: "One or more factual claims are unsupported or contradicted by the sources",
  low_factual_support: "Overall factual support is too weak",
  fabricated_experience: "Claims personal experience the author has not supplied",
  sensitive_information: "May reveal sensitive or confidential information",
  rule_block: "A blocking editorial rule failed",
  duplicate_content: "Too similar to a previously published post",
  mere_summary: "Adds nothing beyond a basic summary",
  below_threshold: "Quality score below the eligibility threshold",
};

export interface AggregateInput {
  llm: LlmEvaluation;
  rules: RuleFinding[];
  threshold: number;
  similarPublished: { id: string; similarity: number } | null;
  minFactualSupport?: number;
}

export interface AggregateResult {
  overall: number;
  breakdown: EvaluationBreakdown;
  claimChecks: ClaimCheck[];
  gateFailures: string[];
  passed: boolean;
  issues: string[];
}

export function aggregateEvaluation(i: AggregateInput): AggregateResult {
  const b = i.llm.scores;
  const breakdown: EvaluationBreakdown = { ...b };

  // Deterministic style warnings cap style_match (the model may be generous).
  const styleWarnings = i.rules.filter((r) => r.severity === "warn" && ["avoid_phrase", "generic_opening", "generic_closing", "emoji", "bullets", "exclamations", "markdown", "repetitive_conclusion", "em_dash", "spelled_percent"].includes(r.rule)).length;
  breakdown.style_match = Math.max(0, Math.min(b.style_match, 100 - 8 * styleWarnings));

  // Factual support can't exceed the share of claims actually supported.
  const factual = i.llm.claim_checks.filter((c) => c.verdict !== "opinion");
  if (factual.length) {
    const supported = factual.filter((c) => c.verdict === "supported").length + 0.5 * factual.filter((c) => c.verdict === "partially_supported").length;
    breakdown.factual_support = Math.min(b.factual_support, Math.round((100 * supported) / factual.length));
  }

  let overall = 0;
  for (const k of Object.keys(EVAL_WEIGHTS) as (keyof EvaluationBreakdown)[]) overall += EVAL_WEIGHTS[k] * breakdown[k];
  overall = Math.round(overall * 100) / 100;

  const gates: string[] = [];
  if (factual.some((c) => c.verdict === "unsupported" || c.verdict === "contradicted")) gates.push("unsupported_claims");
  if (breakdown.factual_support < (i.minFactualSupport ?? 75)) gates.push("low_factual_support");
  if (i.llm.fabricated_experience.present || i.rules.some((r) => r.rule === "personal_claim" && r.severity === "block")) gates.push("fabricated_experience");
  if (i.llm.sensitive_information.present || i.rules.some((r) => r.rule === "sensitive_info" && r.severity === "block")) gates.push("sensitive_information");
  if (i.rules.some((r) => r.severity === "block" && r.rule !== "personal_claim" && r.rule !== "sensitive_info")) gates.push("rule_block");
  if (i.similarPublished) gates.push("duplicate_content");
  if (i.llm.is_mere_summary) gates.push("mere_summary");
  if (overall < i.threshold) gates.push("below_threshold");

  const issues = [
    ...i.llm.issues,
    ...i.llm.fabricated_experience.excerpts.map((e) => `Possible fabricated experience: "${e}"`),
    ...i.llm.sensitive_information.excerpts.map((e) => `Possible sensitive information: "${e}"`),
    ...factual.filter((c) => c.verdict === "unsupported" || c.verdict === "contradicted").map((c) => `Claim ${c.verdict}: "${c.claim}"${c.note ? ` — ${c.note}` : ""}`),
    ...i.rules.filter((r) => r.severity !== "info").map((r) => r.message + (r.excerpt ? ` ("${r.excerpt}")` : "")),
  ];

  return {
    overall,
    breakdown,
    claimChecks: i.llm.claim_checks.map((c) => ({ claim: c.claim, verdict: c.verdict, source_id: c.source_id ?? null, note: c.note })),
    gateFailures: [...new Set(gates)],
    passed: gates.length === 0,
    issues: [...new Set(issues)].slice(0, 30),
  };
}

export const EVALUATOR_SYSTEM = `You are an exacting editor and fact-checker reviewing a LinkedIn post before it can be shown to its author.
You receive: the post, the research dossier (retrieved source excerpts and verified findings), the author's style profile and samples, and the ONLY personal facts the author has supplied.

Do all of the following:
1. Extract EVERY factual claim in the post (numbers, results, names, dates, causal statements, characterisations of what a source says). For each, give a verdict against the SOURCE EXCERPTS:
   - supported: clearly stated in a source excerpt
   - partially_supported: directionally right but overstated, missing a hedge, or imprecise
   - unsupported: not found in the sources (even if it might be true)
   - contradicted: the sources say otherwise
   - opinion: clearly framed as the author's interpretation/opinion (not a factual claim)
   Cite the source_id. Be strict: background facts from general knowledge that are not in the sources are "unsupported" unless they are trivially common knowledge.
2. Score 0-100:
   - factual_support: are claims accurately supported and appropriately hedged?
   - interpretation: is the author's interpretation actually supported by the evidence (no overreach)?
   - value_add: does it add something beyond a summary (insight, mechanism, implication, critique)?
   - style_match: does it sound like the author's samples and voice, free of LinkedIn clichés and AI tells?
   - originality: is the angle fresh relative to the author's recent posts and to typical coverage?
   - clarity: is the reasoning clear and well structured for a technical-but-broad audience?
3. fabricated_experience: does the post claim the author personally did, built, tested, used, researched or experienced anything NOT stated in AUTHOR CONTEXT? Quote the excerpts.
4. sensitive_information: does it reveal confidential, private or security-sensitive information? Quote excerpts.
5. is_mere_summary: true if it only restates the source without independent analysis.
6. issues: concrete, actionable problems. suggested_fixes: concrete edits.

Return JSON: {"claim_checks":[{"claim","verdict","source_id","note"}],"scores":{"factual_support","interpretation","value_add","style_match","originality","clarity"},"fabricated_experience":{"present","excerpts"},"sensitive_information":{"present","excerpts"},"is_mere_summary","issues":[],"suggested_fixes":[]}`;
