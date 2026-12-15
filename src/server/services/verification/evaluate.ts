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
  const styleWarnings = i.rules.filter((r) => r.severity === "warn" && ["avoid_phrase", "generic_opening", "generic_closing", "emoji", "bullets", "dense_paragraph", "exclamations", "markdown", "repetitive_conclusion", "em_dash", "spelled_percent", "structural_sameness"].includes(r.rule)).length;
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
1. Extract EVERY claim in the post and classify each against the SOURCE EXCERPTS:
   - supported: clearly stated in a source excerpt, OR a widely known technical background fact used only to explain how a mechanism works (set source_id to null and note "domain background" for the latter, provided it does not conflict with the sources)
   - partially_supported: directionally right but overstated, missing a caveat from the sources, or imprecise
   - unsupported: asserts a specific number, percentage, benchmark, name, date, quote, or experimental/production result that does not appear in the source excerpts
   - contradicted: the sources say otherwise
   - opinion: interpretation, evaluation, prediction, or commentary clearly framed as the author's view or reaction (including first-person phrasing such as what the author thinks, argues, or finds notable)
   Cite source_id whenever a claim comes from a source. Be strict on numbers, names, dates, and results.
2. Score 0-100:
   - factual_support: are specific factual claims accurately supported by the sources and appropriately qualified?
   - interpretation: is the author's opinion or takeaway earned by the evidence without overreach?
   - value_add: does it offer a clear point of view or explanation beyond restating the source?
   - style_match: does it sound natural, direct, and consistent with the author's voice and samples, free of clichés and AI tells?
   - originality: is the angle fresh relative to the author's recent posts and typical coverage?
   - clarity: is the argument easy to follow in plain spoken English?
3. fabricated_experience: true ONLY if the post claims the author personally built, tested, measured, deployed, used, worked on, or witnessed something in practice that is NOT stated in AUTHOR CONTEXT. First-person opinion, reaction, scepticism, or interpretation of the source is allowed and is NOT fabricated experience. Quote offending excerpts if present.
4. sensitive_information: does it reveal confidential, private or security-sensitive information? Quote excerpts.
5. is_mere_summary: true if it only restates the source, OR if more than half the post simply recaps what the source announced/built rather than developing an original perspective or implication. Score originality and value_add below 60 and flag this in "issues" whenever the post reads primarily like news curation rather than original thinking.
6. issues: concrete, actionable problems. suggested_fixes: concrete edits.

Return JSON: {"claim_checks":[{"claim","verdict","source_id","note"}],"scores":{"factual_support","interpretation","value_add","style_match","originality","clarity"},"fabricated_experience":{"present","excerpts"},"sensitive_information":{"present","excerpts"},"is_mere_summary","issues":[],"suggested_fixes":[]}`;
