import { z } from "zod";
import { fetchText } from "@/lib/http";
import { parseFeed } from "./feed-parser";
import type { RawItem, SourceConnector } from "./types";

const schema = z.object({
  /** arXiv API search_query, e.g. "cat:cs.LG OR cat:cs.AI" */
  query: z.string().min(3),
  maxResults: z.coerce.number().int().min(1).max(100).default(30),
});

/**
 * arXiv API (https://info.arxiv.org/help/api/). Returns Atom.
 * arXiv's terms ask for no more than one request every 3 seconds, and concurrent
 * requests get throttled — so calls are serialised through a module-level queue.
 */
const ARXIV_MIN_INTERVAL_MS = 3100;
let arxivQueue: Promise<unknown> = Promise.resolve();
let lastArxivCall = 0;

function throttled<T>(fn: () => Promise<T>): Promise<T> {
  const run = arxivQueue.then(async () => {
    const wait = lastArxivCall + ARXIV_MIN_INTERVAL_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    try {
      return await fn();
    } finally {
      lastArxivCall = Date.now();
    }
  });
  arxivQueue = run.catch(() => undefined);
  return run;
}

export const arxivConnector: SourceConnector<z.infer<typeof schema>> = {
  id: "arxiv",
  label: "arXiv search",
  description: "Latest preprints matching an arXiv API query. Preprints are not peer reviewed — the dossier flags this.",
  defaultCredibility: "primary",
  fields: [
    { key: "query", label: "search_query", type: "text", required: true, placeholder: "cat:cs.LG OR cat:cs.AI" },
    { key: "maxResults", label: "Max results", type: "number", placeholder: "30" },
  ],
  configSchema: schema,
  async fetch(config, ctx) {
    const params = new URLSearchParams({
      search_query: config.query,
      sortBy: "submittedDate",
      sortOrder: "descending",
      start: "0",
      max_results: String(Math.min(config.maxResults, 100)),
    });
    const { text } = await throttled(() =>
      fetchText(`https://export.arxiv.org/api/query?${params}`, {
        headers: { "user-agent": ctx.userAgent },
        timeoutMs: 30000,
      }),
    );
    const items: RawItem[] = [];
    for (const e of parseFeed(text)) {
      const url = (e.id && /^https?:/.test(e.id) ? e.id : e.link).replace(/^http:/, "https:");
      if (!e.title || !url) continue;
      if (e.published && new Date(e.published) < ctx.since) continue;
      items.push({
        title: e.title,
        url,
        publishedAt: e.published,
        authors: e.authors.slice(0, 12),
        summary: e.summary,
        externalId: url.split("/abs/")[1],
        meta: { preprint: true },
      });
      if (items.length >= ctx.limit) break;
    }
    return items;
  },
};
