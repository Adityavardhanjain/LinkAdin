import "server-only";
import { env } from "@/lib/env";
import { errorMessage } from "@/lib/http";
import type { ResearchSource } from "@/lib/types";
import { canonicalizeUrl, detectDuplicate, type HistoryItem } from "@/server/services/dedup";
import { getConnector, type RawItem } from "@/server/services/research/connectors";
import { computeRelevance } from "@/server/services/scoring";
import { loadPillars, loadPreferences, mapLimit, must, RunLogger, type PipelineCtx } from "./context";

/**
 * Stage 1 — Daily research collection.
 * Fetches every enabled source through its connector, canonicalises URLs,
 * detects duplicates, assigns a pillar, and stores new topics with status "new".
 * Stores only what the source returned: title, URL, date, authors, excerpt.
 */
export async function runCollection(ctx: PipelineCtx, opts: { sourceIds?: string[] } = {}) {
  const run = await RunLogger.start(ctx, "collect");
  const prefs = await loadPreferences(ctx);
  const pillars = await loadPillars(ctx);

  let q = ctx.db.from("research_sources").select("*").eq("user_id", ctx.userId).eq("enabled", true);
  if (opts.sourceIds?.length) q = q.in("id", opts.sourceIds);
  const sources = must(await q, "Load sources") as ResearchSource[];

  const since = new Date(Date.now() - prefs.topic_max_age_days * 86_400_000);
  const historySince = new Date(Date.now() - 180 * 86_400_000).toISOString();
  const [{ data: recentTopics }, { data: published }] = await Promise.all([
    ctx.db
      .from("topics")
      .select("id, title, canonical_url, summary")
      .eq("user_id", ctx.userId)
      .gte("discovered_at", historySince)
      .order("discovered_at", { ascending: false })
      .limit(3000),
    ctx.db.from("published_posts").select("id, content").eq("user_id", ctx.userId).gte("published_at", historySince),
  ]);

  const history: HistoryItem[] = [
    ...(recentTopics ?? []).map((t) => ({ id: t.id, title: t.title, canonical_url: t.canonical_url, text: t.summary, kind: "topic" as const })),
    ...(published ?? []).map((p) => ({ id: p.id, title: (p.content as string).split("\n")[0].slice(0, 200), text: p.content, kind: "published_post" as const })),
  ];
  const knownCanonical = new Set(history.map((h) => h.canonical_url).filter(Boolean));

  const stats = { sources: sources.length, sourcesFailed: 0, fetched: 0, inserted: 0, duplicates: 0, skippedExisting: 0 };

  const perSource = await mapLimit(sources, 5, async (source) => {
    const connector = getConnector(source.connector);
    if (!connector) {
      await markSource(ctx, source.id, "error", `Unknown connector "${source.connector}"`);
      run.error(`Unknown connector ${source.connector}`, source.name);
      stats.sourcesFailed++;
      return { source, items: [] as RawItem[] };
    }
    const parsed = connector.configSchema.safeParse(source.config);
    if (!parsed.success) {
      await markSource(ctx, source.id, "error", `Invalid config: ${parsed.error.message.slice(0, 300)}`);
      run.error("Invalid source config", source.name);
      stats.sourcesFailed++;
      return { source, items: [] as RawItem[] };
    }
    try {
      const items = await connector.fetch(parsed.data, {
        userAgent: env.researchUserAgent(),
        githubToken: env.githubToken(),
        since,
        limit: source.max_items_per_run,
      });
      await markSource(ctx, source.id, "ok", null);
      return { source, items };
    } catch (e) {
      await markSource(ctx, source.id, "error", errorMessage(e).slice(0, 500));
      run.error(e, source.name);
      stats.sourcesFailed++;
      return { source, items: [] as RawItem[] };
    }
  });

  // Process sequentially so cross-source duplicates within this run are caught.
  for (const { source, items } of perSource) {
    stats.fetched += items.length;
    for (const item of items) {
      const canonical = canonicalizeUrl(item.url);
      if (knownCanonical.has(canonical)) {
        stats.skippedExisting++;
        continue;
      }
      const dup = detectDuplicate({ title: item.title, url: item.url, summary: item.summary }, history);
      const rel = computeRelevance(item.title, item.summary, pillars, source.pillar_id);
      const row = {
        user_id: ctx.userId,
        source_id: source.id,
        run_id: run.id,
        title: item.title.slice(0, 500),
        url: item.url,
        canonical_url: canonical,
        source_name: source.name,
        source_credibility: source.credibility,
        external_id: item.externalId ?? null,
        authors: item.authors,
        published_at: item.publishedAt,
        summary: item.summary,
        pillar_id: rel.pillarId,
        matched_keywords: rel.matched.slice(0, 20),
        status: dup.isDuplicate ? "duplicate" : "new",
        duplicate_of: dup.isDuplicate && dup.duplicateOf?.kind === "topic" ? dup.duplicateOf.id : null,
        duplicate_reason: dup.reason,
        score_breakdown: {
          signals: {
            preprint: item.meta?.preprint === true,
            discussion_url: item.discussionUrl ?? null,
            ...(item.meta ?? {}),
          },
        },
      };
      const { data, error } = await ctx.db
        .from("topics")
        .upsert(row, { onConflict: "user_id,canonical_url", ignoreDuplicates: true })
        .select("id");
      if (error) {
        run.error(error.message, `Insert topic "${item.title.slice(0, 60)}"`);
        continue;
      }
      knownCanonical.add(canonical);
      const id = data?.[0]?.id as string | undefined;
      if (id) {
        history.push({ id, title: row.title, canonical_url: canonical, text: item.summary, kind: "topic" });
        if (dup.isDuplicate) stats.duplicates++;
        else stats.inserted++;
      }
    }
  }

  return run.finish(stats, { failed: sources.length > 0 && stats.sourcesFailed === sources.length });
}

async function markSource(ctx: PipelineCtx, id: string, status: string, error: string | null) {
  await ctx.db
    .from("research_sources")
    .update({ last_fetched_at: new Date().toISOString(), last_status: status, last_error: error })
    .eq("id", id)
    .eq("user_id", ctx.userId);
}
