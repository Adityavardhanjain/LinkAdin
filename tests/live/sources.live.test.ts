/**
 * Live check that every seeded source still resolves and parses.
 * Skipped by default; run with:  LIVE=1 npx vitest run tests/live
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_SOURCES } from "@/server/defaults";
import { getConnector } from "@/server/services/research/connectors";

const live = !!process.env.LIVE;

describe.skipIf(!live)("seeded sources", () => {
  for (const s of DEFAULT_SOURCES.filter((x) => x.enabled !== false)) {
    it(`${s.name} (${s.connector})`, async () => {
      const c = getConnector(s.connector)!;
      const cfg = c.configSchema.parse(s.config);
      // Wide window so quiet feeds still return something.
      const items = await c.fetch(cfg, { userAgent: "LinkedInIntelligenceAgent/0.1 (test)", since: new Date(Date.now() - 365 * 86_400_000), limit: 3 });
      for (const i of items) {
        expect(i.title.length).toBeGreaterThan(0);
        expect(i.url).toMatch(/^https?:\/\//);
      }
      // Release feeds filter short notes; others should return at least one item in a year.
      if (s.connector !== "github_releases") expect(items.length).toBeGreaterThan(0);
    }, 60000);
  }
});
