"use server";

import { userPipelineCtx } from "@/lib/auth";
import { act } from "@/server/action-util";
import { runCollection } from "@/server/pipeline/collect";
import { runDossiers } from "@/server/pipeline/dossier";
import { runGeneration } from "@/server/pipeline/generate";
import { learnFromEdits } from "@/server/pipeline/learn";
import { runRanking } from "@/server/pipeline/rank";
import type { ActionResult } from "@/server/action-util";

const paths = ["/", "/research", "/editorial"];

export async function collectNowAction(): Promise<ActionResult> {
  return act(async () => {
    const r = await runCollection(await userPipelineCtx());
    const s = r.stats as { inserted: number; duplicates: number; sourcesFailed: number; sources: number };
    return `Collected from ${s.sources} sources: ${s.inserted} new topics, ${s.duplicates} duplicates${s.sourcesFailed ? `, ${s.sourcesFailed} sources failed` : ""}.`;
  }, paths);
}

export async function rankNowAction(): Promise<ActionResult> {
  return act(async () => {
    const r = await runRanking(await userPipelineCtx());
    const s = r.stats as { considered: number; assessed: number; shortlisted: number; llmConfigured: boolean };
    return `Ranked ${s.considered} topics (${s.assessed} assessed in depth): ${s.shortlisted} shortlisted.${s.llmConfigured ? "" : " LLM not configured — heuristic scores only."}`;
  }, paths);
}

export async function researchNowAction(): Promise<ActionResult> {
  return act(async () => {
    const r = await runDossiers(await userPipelineCtx(), { limit: 2 });
    const s = r.stats as { attempted: number; built: number; eligible: number };
    if (!s.attempted) return "No shortlisted topics waiting for research.";
    return `Researched ${s.built}/${s.attempted} topics; ${s.eligible} now eligible for drafting.`;
  }, paths);
}

export async function generateNowAction(): Promise<ActionResult> {
  return act(async () => {
    const r = await runGeneration(await userPipelineCtx());
    const s = r.stats as { selected: number; draftsReadyForReview: number; heldBackByQA: number };
    if (!s.selected) return "No topic met the publishing bar — no drafts generated. That's fine.";
    return `Generated ${s.selected} draft(s): ${s.draftsReadyForReview} ready for review, ${s.heldBackByQA} held back by QA.`;
  }, paths);
}

export async function learnNowAction(): Promise<ActionResult> {
  return act(async () => {
    const r = await learnFromEdits(await userPipelineCtx());
    const s = r.stats as { editsConsidered: number; rules: number; avoidSuggestions: number };
    return `Analysed ${s.editsConsidered} edited approvals: ${s.rules} active rules, ${s.avoidSuggestions} avoid-phrase suggestions.`;
  }, ["/profile"]);
}
