import { z } from "zod";
import { fetchJson } from "@/lib/http";
import type { RawItem, SourceConnector } from "./types";

const schema = z.object({
  minPoints: z.coerce.number().int().min(10).max(5000).default(200),
  /** Optional Algolia full-text query to focus results. */
  query: z.string().optional(),
});

interface HnHit {
  objectID: string;
  title: string | null;
  url: string | null;
  author: string;
  points: number;
  num_comments: number;
  created_at: string;
}

/**
 * Hacker News via the public Algolia API (https://hn.algolia.com/api).
 * Community signal only: the topic URL is the ORIGINAL article; the HN thread is
 * kept as a discussion link. Credibility defaults to "community".
 */
export const hackerNewsConnector: SourceConnector<z.infer<typeof schema>> = {
  id: "hacker_news",
  label: "Hacker News (Algolia)",
  description: "High-scoring HN stories linking to external articles. Useful for discovery; never treated as a primary source.",
  defaultCredibility: "community",
  fields: [
    { key: "minPoints", label: "Minimum points", type: "number", placeholder: "200" },
    { key: "query", label: "Search query (optional)", type: "text" },
  ],
  configSchema: schema,
  async fetch(config, ctx) {
    const since = Math.floor(ctx.since.getTime() / 1000);
    const params = new URLSearchParams({
      tags: "story",
      numericFilters: `points>=${config.minPoints},created_at_i>${since}`,
      hitsPerPage: String(Math.min(50, ctx.limit * 2)),
    });
    if (config.query) params.set("query", config.query);
    const data = await fetchJson<{ hits: HnHit[] }>(`https://hn.algolia.com/api/v1/search?${params}`, {
      headers: { "user-agent": ctx.userAgent },
      timeoutMs: 12000,
    });
    const items: RawItem[] = [];
    for (const h of data.hits) {
      if (!h.title || !h.url || !/^https?:\/\//.test(h.url)) continue;
      let host = "";
      try {
        host = new URL(h.url).hostname.replace(/^www\./, "");
      } catch {
        continue;
      }
      items.push({
        title: h.title,
        url: h.url,
        publishedAt: h.created_at,
        authors: [],
        summary: `Discussed on Hacker News (${h.points} points, ${h.num_comments} comments). Original source: ${host}.`,
        externalId: `hn:${h.objectID}`,
        discussionUrl: `https://news.ycombinator.com/item?id=${h.objectID}`,
        meta: { hnPoints: h.points, hnComments: h.num_comments, originHost: host },
      });
      if (items.length >= ctx.limit) break;
    }
    return items;
  },
};
