/**
 * Optional live smoke test against real public sources (no credentials needed).
 * Skipped by default; run with:  LIVE=1 npx vitest run tests/live
 */
import { describe, expect, it } from "vitest";
import { arxivConnector } from "@/server/services/research/connectors/arxiv";
import { hackerNewsConnector } from "@/server/services/research/connectors/hacker-news";
import { rssConnector } from "@/server/services/research/connectors/rss";

const live = !!process.env.LIVE;
const ctx = { userAgent: "LinkedInIntelligenceAgent/0.1 (test)", since: new Date(Date.now() - 30 * 86_400_000), limit: 5 };

describe.skipIf(!live)("live connectors", () => {
  it("arXiv returns recent preprints with real abs URLs", async () => {
    const items = await arxivConnector.fetch({ query: "cat:cs.LG", maxResults: 5 }, ctx);
    expect(items.length).toBeGreaterThan(0);
    expect(items[0].url).toMatch(/^https:\/\/arxiv\.org\/abs\//);
  }, 30000);

  it("RSS connector parses a real feed", async () => {
    const items = await rssConnector.fetch({ url: "https://huggingface.co/blog/feed.xml" }, ctx);
    expect(items.length).toBeGreaterThan(0);
    expect(items[0].url).toMatch(/^https?:\/\//);
  }, 30000);

  it("Hacker News connector returns external article URLs", async () => {
    const items = await hackerNewsConnector.fetch({ minPoints: 300 }, ctx);
    for (const i of items) expect(i.url).not.toMatch(/news\.ycombinator\.com/);
  }, 30000);
});
