import "server-only";
import { z } from "zod";
import type { DossierPoint, DossierSource, KeyFinding, ScoreBreakdown, Topic } from "@/lib/types";
import { titleSimilarity, truncate } from "@/lib/text";
import { canonicalizeUrl } from "@/server/services/dedup";
import { computeResearchQuality, isPrimaryArtifactUrl, sourceText, verifyQuote } from "@/server/services/research/evidence";
import { findHnDiscussion, primaryLinksFrom, retrieveDocument } from "@/server/services/research/retrieve";
import { decideEligibility, normalizeWeights } from "@/server/services/scoring";
import { loadPreferences, must, RunLogger, type PipelineCtx } from "./context";

const pointSchema = z.object({
  point: z.string().min(3).max(800),
  source_id: z.string().nullable().optional(),
  quote: z.string().max(600).nullable().optional(),
  inferred: z.boolean().default(false),
});

const analysisSchema = z.object({
  key_findings: z.array(z.object({ finding: z.string().min(3).max(800), source_id: z.string(), quote: z.string().min(3).max(600) })).max(10),
  whats_new: z.string().max(1500),
  limitations: z.array(pointSchema).max(8),
  counterarguments: z.array(pointSchema).max(8),
  implications: z.array(pointSchema).max(8),
  claims_requiring_attention: z.array(z.object({ claim: z.string().max(600), reason: z.string().max(600) })).max(10),
  selection_reasoning: z.string().max(1500),
});

const ANALYST_SYSTEM = `You are a meticulous research analyst preparing a fact dossier for a technical writer.
You will receive one or more SOURCE documents, each labelled [S1], [S2], … with its URL and the text that was actually retrieved.

Rules — these are absolute:
1. Use ONLY the provided source text. Do not add facts from memory, even if you believe them to be true.
2. Every key finding MUST include "source_id" and a "quote" copied VERBATIM (exact words, ≤ 40 words) from that source's text. If you cannot quote it, do not include it.
3. Never invent URLs, dates, numbers, names, or results. Do not cite sources that were not provided.
4. Limitations, counterarguments and implications may be your own analysis — mark those "inferred": true and leave quote null. If a source states it, give source_id and a verbatim quote and "inferred": false.
5. Discussion sources (e.g. forum comments) are opinions, never evidence for factual findings. Use them only for counterarguments, attributed as community opinion.
6. "whats_new": state precisely what is new relative to prior work, as far as the sources establish it. If the sources do not establish novelty, say so.
7. "claims_requiring_attention": list claims a careful writer should hedge or avoid — vendor/benchmark claims without independent replication, preprint status, small samples, extrapolations, ambiguous numbers.
8. "selection_reasoning": 2-4 sentences on why this topic is (or is not) worth a thoughtful post for an audience interested in AI, CS, data systems, engineering and science.

Return ONLY a single JSON object matching this exact schema:
{
  "key_findings": [{"finding": "concise factual finding", "source_id": "S1", "quote": "verbatim quote from S1"}],
  "whats_new": "what is genuinely new according to the sources",
  "limitations": [{"point": "limitation", "source_id": "S1 or null", "quote": "verbatim quote or null", "inferred": false}],
  "counterarguments": [{"point": "counterargument", "source_id": "S1 or null", "quote": "verbatim quote or null", "inferred": true}],
  "implications": [{"point": "implication", "source_id": null, "quote": null, "inferred": true}],
  "claims_requiring_attention": [{"claim": "claim to hedge", "reason": "why"}],
  "selection_reasoning": "2-4 sentences on why this topic is or is not worth a post"
}`;

/**
 * Stage 3 — Research & source verification.
 * Retrieves the primary source, finds linked primary artifacts, related coverage
 * already in the database, and community discussion; asks the LLM to extract
 * quoted findings; verifies every quote against the retrieved text; computes a
 * deterministic research-quality score; then re-evaluates topic eligibility.
 */
export async function buildDossier(ctx: PipelineCtx, topicId: string) {
  const prefs = await loadPreferences(ctx);
  const topic = must(
    await ctx.db.from("topics").select("*").eq("id", topicId).eq("user_id", ctx.userId).single(),
    "Load topic",
  ) as Topic;
  const previousStatus = topic.status;
  await ctx.db.from("topics").update({ status: "researching" }).eq("id", topic.id);

  try {
    const signals = ((topic.score_breakdown as ScoreBreakdown)?.signals ?? {}) as Record<string, unknown>;
    const sources: DossierSource[] = [];
    const add = (s: Omit<DossierSource, "id">) => {
      const src = { ...s, id: `S${sources.length + 1}` };
      sources.push(src);
      return src;
    };

    // S1 — the topic's own source page.
    const primaryDoc = await retrieveDocument(topic.url);
    const feedExcerptUsable = topic.summary.length >= 400;
    const primaryText = primaryDoc.ok ? primaryDoc.text : feedExcerptUsable ? topic.summary : "";
    add({
      url: topic.url,
      title: primaryDoc.title ?? topic.title,
      kind: topic.source_credibility === "community" ? "reference" : "primary",
      origin: primaryDoc.ok ? "topic source (page retrieved)" : feedExcerptUsable ? "topic source (feed excerpt only)" : "topic source (unreachable)",
      fetched: primaryText.length > 0,
      published_at: topic.published_at ?? primaryDoc.publishedAt,
      excerpt: primaryText,
      image_url: primaryDoc.imageUrl ?? null,
      image_alt: primaryDoc.imageAlt ?? null,
      candidate_images: primaryDoc.images ?? [],
    });

    // Primary artifacts linked from the page (paper, repo, official release).
    const selfCanon = canonicalizeUrl(topic.url);
    const linked = primaryDoc.ok ? primaryLinksFrom(primaryDoc, selfCanon, 2) : [];
    for (const link of linked) {
      const doc = await retrieveDocument(link);
      if (!doc.ok) continue;
      add({ url: doc.url, title: doc.title ?? link, kind: "primary", origin: "linked from topic source", fetched: true, published_at: doc.publishedAt, excerpt: doc.text, image_url: doc.imageUrl ?? null, image_alt: doc.imageAlt ?? null, candidate_images: doc.images ?? [] });
    }

    // Independent coverage of the same story already discovered from another source.
    const { data: related } = await ctx.db
      .from("topics")
      .select("id, title, url, source_name, source_id, published_at, canonical_url")
      .eq("user_id", ctx.userId)
      .or(`duplicate_of.eq.${topic.id}${topic.duplicate_of ? `,id.eq.${topic.duplicate_of}` : ""}`)
      .limit(5);
    const candidates = (related ?? []).filter(
      (r) => r.id !== topic.id && r.source_id !== topic.source_id && titleSimilarity(r.title, topic.title) > 0.4,
    );
    for (const r of candidates.slice(0, 1)) {
      if (sources.some((s) => canonicalizeUrl(s.url) === r.canonical_url)) continue;
      const doc = await retrieveDocument(r.url);
      if (!doc.ok) continue;
      add({ url: doc.url, title: doc.title ?? r.title, kind: "independent", origin: `independent coverage (${r.source_name})`, fetched: true, published_at: r.published_at, excerpt: doc.text });
    }

    // Community discussion (counterarguments only).
    const hn = await findHnDiscussion(topic.url, (signals.discussion_url as string | undefined) ?? null);
    if (hn) add({ url: hn.url, title: hn.title, kind: "discussion", origin: "hn_algolia", fetched: true, published_at: null, excerpt: hn.excerpt });

    // Budget the text sent to the model, and store exactly what the model saw so
    // later quote verification runs against the same text.
    const budgetFor = (s: DossierSource) => (s.id === "S1" ? 14000 : s.kind === "discussion" ? 5000 : 7000);
    for (const s of sources) s.excerpt = truncate(s.excerpt, budgetFor(s));
    const sourceBlock = sources
      .filter((s) => s.fetched)
      .map((s) => `[${s.id}] (${s.kind}) ${s.title}\nURL: ${s.url}\nPublished: ${s.published_at ?? "not stated"}\n---\n${s.excerpt}`)
      .join("\n\n=====\n\n");

    let analysis: z.infer<typeof analysisSchema> | null = null;
    let model: string | null = null;
    if (sourceBlock) {
      const userMsg = `TOPIC: ${topic.title}\nSOURCE NAME: ${topic.source_name} (${topic.source_credibility})${signals.preprint ? "\nNOTE: arXiv preprint — not peer reviewed." : ""}\n${topic.user_notes ? `AUTHOR'S NOTES: ${topic.user_notes}\n` : ""}\n${sourceBlock}`;
      const res = await ctx.llm().completeJson(
        { system: ANALYST_SYSTEM, messages: [{ role: "user", content: userMsg }], temperature: 0.1, maxTokens: 4000 },
        analysisSchema,
      );
      analysis = res.data;
      model = res.model;
    }

    const validIds = new Set(sources.filter((s) => s.fetched && s.kind !== "discussion").map((s) => s.id));
    const findings: KeyFinding[] = (analysis?.key_findings ?? []).map((f) => {
      const text = validIds.has(f.source_id) ? sourceText(sources, f.source_id) : null;
      const check = text ? verifyQuote(f.quote, text) : { verified: false };
      return { finding: f.finding, source_id: f.source_id, quote: f.quote, quote_verified: check.verified };
    });
    const toPoints = (arr: z.infer<typeof pointSchema>[]): DossierPoint[] =>
      arr.map((p) => {
        const text = p.source_id ? sourceText(sources, p.source_id) : null;
        const verified = !!(p.quote && text && verifyQuote(p.quote, text).verified);
        return { point: p.point, source_id: p.source_id ?? null, quote: p.quote ?? null, quote_verified: verified, inferred: p.inferred || !verified };
      });

    const verified = findings.filter((f) => f.quote_verified).length;
    const independentFetched = sources.filter((s) => s.id !== "S1" && s.fetched && (s.kind === "independent" || s.kind === "primary")).length;
    const primaryFetched = sources[0].fetched;
    const quality = computeResearchQuality({
      primaryCredibility: topic.source_credibility,
      primaryFetched,
      preprint: signals.preprint === true,
      verifiedFindings: verified,
      totalFindings: findings.length,
      independentSourcesFetched: independentFetched,
      referencesPrimaryArtifact: linked.length > 0 || isPrimaryArtifactUrl(topic.url),
    });

    const status = !analysis ? "failed" : verified >= 2 && primaryFetched ? "ready" : "insufficient_evidence";
    const dossierRow = {
      user_id: ctx.userId,
      topic_id: topic.id,
      status,
      sources,
      key_findings: findings,
      whats_new: analysis?.whats_new ?? "",
      limitations: toPoints(analysis?.limitations ?? []),
      counterarguments: toPoints(analysis?.counterarguments ?? []),
      implications: toPoints(analysis?.implications ?? []),
      claims_requiring_attention: [
        ...(signals.preprint ? [{ claim: "Source is an arXiv preprint", reason: "Not peer reviewed; findings may change." }] : []),
        ...(analysis?.claims_requiring_attention ?? []),
        ...findings.filter((f) => !f.quote_verified).map((f) => ({ claim: f.finding, reason: "Quote could not be matched to the retrieved source text — do not use without checking." })),
      ],
      selection_reasoning: [topic.scoring_rationale, analysis?.selection_reasoning].filter(Boolean).join("\n\n"),
      research_quality: quality.score,
      evidence_stats: {
        sources: sources.length,
        fetched: sources.filter((s) => s.fetched).length,
        findings: findings.length,
        verified_findings: verified,
        independent_sources: independentFetched,
      },
      model,
    };
    const saved = await ctx.db.from("research_dossiers").insert(dossierRow as Record<string, unknown>).select("id").single();
    const dossierId = (must(saved, "Save dossier") as { id: string }).id;

    // Re-score with evidence-based research quality and full gates.
    const weights = normalizeWeights(prefs.scoring_weights);
    const breakdown = (topic.score_breakdown ?? {}) as ScoreBreakdown;
    const dims = { ...(breakdown.dimensions ?? {}), research_quality: quality.score };
    const decision = decideEligibility(dims, weights, prefs.eligibility_threshold, {
      isDuplicate: false,
      llmAssessed: topic.llm_assessed,
      minResearchQuality: prefs.min_research_quality,
      requireDossier: true,
      dossier: { status, primaryFetched, verifiedFindings: verified, unverifiedFindings: findings.length - verified },
    });
    await ctx.db
      .from("topics")
      .update({
        status: previousStatus === "saved" ? "saved" : decision.eligible ? "dossier_ready" : "ineligible",
        score_breakdown: {
          ...breakdown,
          dimensions: dims,
          weights,
          phase: "post_dossier",
          signals: { ...signals, research_quality_explanation: quality.explanation },
        },
        total_score: decision.total,
        eligible: decision.eligible,
        gate_failures: decision.gateFailures,
      })
      .eq("id", topic.id);

    return { dossierId, status, researchQuality: quality.score, eligible: decision.eligible, total: decision.total, gateFailures: decision.gateFailures };
  } catch (e) {
    await ctx.db.from("topics").update({ status: previousStatus }).eq("id", topic.id);
    throw e;
  }
}

/** Builds dossiers for the best shortlisted topics. Bounded per run for serverless time limits. */
export async function runDossiers(ctx: PipelineCtx, opts: { limit?: number } = {}) {
  const run = await RunLogger.start(ctx, "dossier");
  const limit = opts.limit ?? 3;
  const topics = must(
    await ctx.db
      .from("topics")
      .select("id, title")
      .eq("user_id", ctx.userId)
      .eq("status", "shortlisted")
      .order("total_score", { ascending: false })
      .limit(limit),
    "Load shortlisted topics",
  ) as { id: string; title: string }[];

  const results: Awaited<ReturnType<typeof buildDossier>>[] = [];
  for (const t of topics) {
    try {
      results.push(await buildDossier(ctx, t.id));
    } catch (e) {
      run.error(e, `Dossier for "${t.title.slice(0, 60)}"`);
    }
  }
  return run.finish({
    attempted: topics.length,
    built: results.length,
    eligible: results.filter((r) => r.eligible).length,
    insufficient: results.filter((r) => r.status !== "ready").length,
  });
}
