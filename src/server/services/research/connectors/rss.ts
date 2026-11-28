import { z } from "zod";
import { fetchText } from "@/lib/http";
import { parseFeed } from "./feed-parser";
import type { RawItem, SourceConnector } from "./types";

const schema = z.object({
  url: z.url(),
  /** Optional: only keep items whose title/summary contains one of these words. */
  includeKeywords: z.array(z.string()).optional(),
});

export const rssConnector: SourceConnector<z.infer<typeof schema>> = {
  id: "rss",
  label: "RSS / Atom feed",
  description: "Any RSS 2.0, RSS 1.0 (RDF) or Atom feed — blogs, agencies, journals.",
  defaultCredibility: "reputable",
  fields: [
    { key: "url", label: "Feed URL", type: "url", required: true, placeholder: "https://example.com/feed.xml" },
    { key: "includeKeywords", label: "Only include items mentioning (comma-separated)", type: "text" },
  ],
  configSchema: schema,
  async fetch(config, ctx) {
    const { text } = await fetchText(config.url, {
      headers: { "user-agent": ctx.userAgent, accept: "application/rss+xml, application/atom+xml, application/xml, text/xml" },
      timeoutMs: 15000,
    });
    const kws = (config.includeKeywords ?? []).map((k) => k.toLowerCase()).filter(Boolean);
    const items: RawItem[] = [];
    for (const e of parseFeed(text)) {
      if (!e.title || !/^https?:\/\//.test(e.link)) continue;
      if (e.published && new Date(e.published) < ctx.since) continue;
      if (kws.length) {
        const hay = `${e.title} ${e.summary}`.toLowerCase();
        if (!kws.some((k) => hay.includes(k))) continue;
      }
      items.push({ title: e.title, url: e.link, publishedAt: e.published, authors: e.authors, summary: e.summary, externalId: e.id ?? undefined });
      if (items.length >= ctx.limit) break;
    }
    return items;
  },
};
