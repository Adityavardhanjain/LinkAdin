import { z } from "zod";
import { fetchJson } from "@/lib/http";
import { normalizeWhitespace } from "@/lib/text";
import type { RawItem, SourceConnector } from "./types";

const schema = z.object({
  repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/, "Use owner/repo"),
  includePrereleases: z.boolean().default(false),
  /** Skip releases whose notes are shorter than this (filters trivial build tags). */
  minBodyLength: z.coerce.number().int().min(0).default(200),
});

interface GhRelease {
  html_url: string;
  name: string | null;
  tag_name: string;
  body: string | null;
  draft: boolean;
  prerelease: boolean;
  published_at: string | null;
  author?: { login: string };
  id: number;
}

export const githubReleasesConnector: SourceConnector<z.infer<typeof schema>> = {
  id: "github_releases",
  label: "GitHub releases",
  description: "Published releases of a GitHub repository (official REST API). Set GITHUB_TOKEN for higher rate limits.",
  defaultCredibility: "primary",
  fields: [
    { key: "repo", label: "Repository (owner/repo)", type: "text", required: true, placeholder: "duckdb/duckdb" },
    { key: "includePrereleases", label: "Include pre-releases", type: "boolean" },
    { key: "minBodyLength", label: "Min release-notes length", type: "number", placeholder: "200" },
  ],
  configSchema: schema,
  async fetch(config, ctx) {
    const headers: Record<string, string> = {
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "user-agent": ctx.userAgent,
    };
    if (ctx.githubToken) headers.authorization = `Bearer ${ctx.githubToken}`;
    const releases = await fetchJson<GhRelease[]>(
      `https://api.github.com/repos/${config.repo}/releases?per_page=${Math.min(20, ctx.limit * 2)}`,
      { headers, timeoutMs: 15000 },
    );
    const items: RawItem[] = [];
    for (const r of releases) {
      if (r.draft || (r.prerelease && !config.includePrereleases)) continue;
      if (r.published_at && new Date(r.published_at) < ctx.since) continue;
      const body = r.body ?? "";
      if (body.length < config.minBodyLength) continue;
      items.push({
        title: `${config.repo} ${r.name?.trim() || r.tag_name}`,
        url: r.html_url,
        publishedAt: r.published_at,
        authors: r.author ? [r.author.login] : [],
        summary: normalizeWhitespace(body.replace(/[#*`>|]/g, " ")).slice(0, 2000),
        externalId: String(r.id),
        meta: { release: true, tag: r.tag_name },
      });
      if (items.length >= ctx.limit) break;
    }
    return items;
  },
};
