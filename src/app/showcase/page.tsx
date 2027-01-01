import type { Metadata } from "next";
import { loadPublicShowcaseData, type PublicShowcaseData } from "@/server/services/showcase";
import { ShowcaseGallery } from "@/components/showcase-gallery";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "LinkAdin · Autonomous Technical Editorial Pipeline",
  description:
    "Public portfolio showcase of LinkAdin: an autonomous research, quote-verification, editorial writing, visual generation, and LinkedIn publishing pipeline.",
  robots: { index: true, follow: true },
};

const REPO_URL = "https://github.com/Adityavardhanjain/LinkAdin";

const PIPELINE_STAGES = [
  {
    step: "01",
    name: "Multi-Source Ingestion",
    detail: "Collects primary announcements from AI labs, engineering blogs, arXiv papers, GitHub releases, and developer forums.",
  },
  {
    step: "02",
    name: "Multi-Signal Ranking",
    detail: "Scores every candidate across novelty, technical depth, discussion potential, freshness, and semantic deduplication.",
  },
  {
    step: "03",
    name: "Quote-Verified Dossiers",
    detail: "Fetches primary source text and verifies verbatim quotes deterministically before any prose is drafted.",
  },
  {
    step: "04",
    name: "Two-Stage Writing & QA",
    detail: "Separates plain-text prose drafting from metadata extraction, then runs deterministic rule checks, structural sameness checks, and independent LLM factual evaluation.",
  },
  {
    step: "05",
    name: "Visuals & Project Deep-Dives",
    detail: "Pairs posts with primary editorial imagery or 1080×1350 Satori infographics, and drafts weekly first-person breakdowns of real modules from the author's GitHub repositories.",
  },
  {
    step: "06",
    name: "Verified Publish & Learn",
    detail: "Enforces SHA-256 content-hash integrity at publish time via LinkedIn's official REST API on a Tue/Wed/Thu IST cadence, syncing public engagement to evolve writing rules weekly.",
  },
];

const GUARANTEES = [
  {
    title: "Zero Fabricated Claims",
    body: "Every benchmark, version number, and factual assertion is verified against primary source quotes. First-person opinion is allowed; invented experience or unverified stats are blocked.",
  },
  {
    title: "Cryptographic Publish Binding",
    body: "Approved posts are bound to a SHA-256 hash of exact body + deterministically ordered hashtags. If anything drifts between approval and publish, the state machine halts instead of posting.",
  },
  {
    title: "Official APIs & Encrypted Credentials",
    body: "Uses LinkedIn OAuth 2.0 and the official REST Posts & Documents APIs exclusively — zero browser scraping or cookie automation. OAuth tokens are encrypted at rest with AES-256-GCM.",
  },
  {
    title: "Exact-Minute Autonomous Ops",
    body: "Supabase pg_cron + pg_net trigger exact-minute publishing, daily public-metadata sync, and weekly learning loops with idempotent schedule claims and non-blocking media fallbacks.",
  },
];

const TECH_STACK = [
  "Next.js 16 (App Router)",
  "React 19",
  "TypeScript",
  "Tailwind CSS 4",
  "Supabase Postgres & Storage",
  "Supabase pg_cron + pg_net",
  "Google Gemini API",
  "LinkedIn REST API",
  "next/og (Satori)",
  "pdf-lib",
  "n8n Orchestration",
  "Vitest",
  "Vercel",
];

const EMPTY_DATA: PublicShowcaseData = {
  stats: { publishedPosts: 0, topicsAnalyzed: 0, dossiersBuilt: 0, activeSources: 0 },
  pillars: [],
  posts: [],
};

export default async function ShowcasePage() {
  let data: PublicShowcaseData = EMPTY_DATA;
  try {
    data = await loadPublicShowcaseData();
  } catch {
    // Render architecture & static showcase gracefully even if DB env is not configured.
  }

  return (
    <div className="min-h-screen bg-canvas text-ink">
      {/* Top navigation */}
      <header className="sticky top-0 z-20 border-b border-line bg-canvas/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-5 py-3.5 sm:px-8">
          <a href="#top" className="flex items-baseline gap-2.5">
            <span className="font-serif text-xl tracking-tight text-ink">LinkAdin</span>
            <span className="hidden text-xs text-ink-faint sm:inline">Public Project Showcase</span>
          </a>
          <nav className="flex items-center gap-5 text-xs font-medium text-ink-soft">
            <a href="#architecture" className="hidden transition hover:text-ink sm:inline">
              Architecture
            </a>
            <a href="#posts" className="transition hover:text-ink">
              Generated Posts
            </a>
            <a href="#stack" className="hidden transition hover:text-ink md:inline">
              Tech Stack
            </a>
            <a
              href={REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-lg bg-ink px-3 py-1.5 text-xs font-medium text-white transition hover:bg-ink/90"
            >
              GitHub ↗
            </a>
          </nav>
        </div>
      </header>

      <main id="top" className="mx-auto max-w-5xl px-5 pb-20 pt-12 sm:px-8 sm:pt-16">
        {/* Hero */}
        <section className="max-w-3xl">
          <div className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1 text-[11px] font-medium text-ink-soft">
            <span className="h-1.5 w-1.5 rounded-full bg-good" />
            Live Autonomous Editorial System · Read-Only Portfolio Display
          </div>
          <h1 className="mt-5 font-serif text-4xl leading-[1.12] tracking-tight text-ink sm:text-5xl">
            From primary engineering research to verified LinkedIn posts — end to end.
          </h1>
          <p className="mt-5 text-[15.5px] leading-relaxed text-ink-soft">
            <strong>LinkAdin</strong> is a full-stack autonomous research, verification, and publishing engine built with
            Next.js, Supabase, n8n, and Gemini. It monitors primary AI and systems engineering sources, builds
            quote-verified dossiers, drafts grounded commentary and weekly GitHub project deep-dives with independent QA
            gates, generates editorial visuals, and publishes automatically through LinkedIn&apos;s official REST API.
          </p>
          <div className="mt-7 flex flex-wrap items-center gap-3">
            <a
              href="#posts"
              className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white shadow-xs transition hover:bg-accent/90"
            >
              Browse Generated Posts
            </a>
            <a
              href="#architecture"
              className="rounded-lg border border-line-strong bg-surface px-4 py-2 text-sm font-medium text-ink transition hover:bg-[#f1efea]"
            >
              Explore Architecture
            </a>
            <a
              href={REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-lg border border-line bg-transparent px-4 py-2 text-sm font-medium text-ink-soft transition hover:border-line-strong hover:text-ink"
            >
              View Source on GitHub ↗
            </a>
          </div>
        </section>

        {/* Live telemetry counters (aggregate non-confidential counts only) */}
        <section className="mt-12 grid grid-cols-2 gap-3.5 sm:grid-cols-4">
          {[
            { label: "Posts Published", value: data.stats.publishedPosts.toLocaleString(), sub: "Live on LinkedIn" },
            { label: "Topics Analyzed", value: data.stats.topicsAnalyzed.toLocaleString(), sub: "Ingested & ranked" },
            { label: "Verified Dossiers", value: data.stats.dossiersBuilt.toLocaleString(), sub: "Quote-checked briefs" },
            { label: "Active Sources", value: data.stats.activeSources.toLocaleString(), sub: "Primary feeds & repos" },
          ].map((item) => (
            <div
              key={item.label}
              className="rounded-xl border border-line bg-surface px-4 py-4 shadow-[0_1px_2px_rgba(0,0,0,0.02)]"
            >
              <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-ink-faint">{item.label}</p>
              <p className="mt-1.5 font-serif text-3xl tabular-nums text-ink">{item.value}</p>
              <p className="mt-1 text-xs text-ink-soft">{item.sub}</p>
            </div>
          ))}
        </section>

        {/* Architecture */}
        <section id="architecture" className="mt-16 scroll-mt-20">
          <div className="max-w-2xl">
            <p className="font-mono text-[11px] font-medium uppercase tracking-[0.1em] text-accent">System Architecture</p>
            <h2 className="mt-1.5 font-serif text-2xl tracking-tight text-ink sm:text-3xl">
              Six deterministic stages from raw feed to published post
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-ink-soft">
              Every stage is bounded, auditable, and testable in isolation. LLMs handle synthesis and drafting, while
              plain TypeScript enforces factual grounding, deduplication, and publish-time integrity.
            </p>
          </div>

          <div className="mt-7 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {PIPELINE_STAGES.map((stage) => (
              <div key={stage.step} className="rounded-xl border border-line bg-surface p-5">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-semibold text-accent">{stage.step}</span>
                  <span className="h-px flex-1 bg-line mx-3" />
                </div>
                <h3 className="mt-3 font-serif text-lg text-ink">{stage.name}</h3>
                <p className="mt-2 text-[13px] leading-relaxed text-ink-soft">{stage.detail}</p>
              </div>
            ))}
          </div>

          <div className="mt-6 grid gap-4 sm:grid-cols-2">
            {GUARANTEES.map((g) => (
              <div key={g.title} className="rounded-xl border border-line bg-[#f1efea]/70 p-5">
                <h3 className="text-sm font-semibold text-ink">{g.title}</h3>
                <p className="mt-1.5 text-[13px] leading-relaxed text-ink-soft">{g.body}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Editorial Pillars */}
        {data.pillars.length > 0 && (
          <section className="mt-16">
            <p className="font-mono text-[11px] font-medium uppercase tracking-[0.1em] text-accent">Editorial Scope</p>
            <h2 className="mt-1.5 font-serif text-2xl tracking-tight text-ink sm:text-3xl">
              Content pillars tracked by the pipeline
            </h2>
            <div className="mt-6 grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
              {data.pillars.map((pillar) => (
                <div key={pillar.name} className="rounded-xl border border-line bg-surface p-4">
                  <h3 className="text-sm font-semibold text-ink">{pillar.name}</h3>
                  {pillar.description && (
                    <p className="mt-1.5 text-xs leading-relaxed text-ink-soft">{pillar.description}</p>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Live Generated Posts Showcase */}
        <section id="posts" className="mt-16 scroll-mt-20">
          <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
            <div className="max-w-2xl">
              <p className="font-mono text-[11px] font-medium uppercase tracking-[0.1em] text-accent">Live Output</p>
              <h2 className="mt-1.5 font-serif text-2xl tracking-tight text-ink sm:text-3xl">
                Posts generated and published by LinkAdin
              </h2>
              <p className="mt-2 text-sm text-ink-soft">
                Real posts drafted, fact-checked, and published automatically by this pipeline. Filter by pillar or open
                the live post directly on LinkedIn.
              </p>
            </div>
            <span className="font-mono text-xs text-ink-faint">
              Showing {data.posts.length} published {data.posts.length === 1 ? "post" : "posts"}
            </span>
          </div>

          <ShowcaseGallery posts={data.posts} />
        </section>

        {/* Tech Stack */}
        <section id="stack" className="mt-16 scroll-mt-20 rounded-2xl border border-line bg-surface p-6 sm:p-8">
          <p className="font-mono text-[11px] font-medium uppercase tracking-[0.1em] text-accent">Implementation</p>
          <h2 className="mt-1.5 font-serif text-2xl tracking-tight text-ink">Tech Stack</h2>
          <div className="mt-5 flex flex-wrap gap-2">
            {TECH_STACK.map((tech) => (
              <span
                key={tech}
                className="rounded-full border border-line bg-canvas px-3.5 py-1.5 text-xs font-medium text-ink"
              >
                {tech}
              </span>
            ))}
          </div>
        </section>
      </main>

      <footer className="border-t border-line bg-[#f1efea]/60">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-5 py-6 text-xs text-ink-faint sm:px-8">
          <p>LinkAdin · Public read-only portfolio showcase (no private dashboard data or credentials exposed).</p>
          <a
            href={REPO_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-ink-soft hover:text-ink"
          >
            github.com/Adityavardhanjain/LinkAdin ↗
          </a>
        </div>
      </footer>
    </div>
  );
}
