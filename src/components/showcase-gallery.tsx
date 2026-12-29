"use client";

import { useMemo, useState } from "react";
import type { ShowcasePost } from "@/server/services/showcase";

function formatShortDate(ymd: string): string {
  const dt = new Date(`${ymd}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return ymd;
  return dt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

export function ShowcaseGallery({ posts }: { posts: ShowcasePost[] }) {
  const pillars = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of posts) counts.set(p.pillar, (counts.get(p.pillar) ?? 0) + 1);
    return ["All", ...[...counts.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name)];
  }, [posts]);

  const [selectedPillar, setSelectedPillar] = useState("All");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const visible = useMemo(
    () => (selectedPillar === "All" ? posts : posts.filter((p) => p.pillar === selectedPillar)),
    [posts, selectedPillar],
  );

  if (posts.length === 0) {
    return (
      <div className="rounded-xl border border-line bg-surface px-6 py-12 text-center text-sm text-ink-soft">
        Published posts will appear here automatically as the pipeline runs.
      </div>
    );
  }

  return (
    <div>
      {pillars.length > 2 && (
        <div className="mb-6 flex flex-wrap gap-2">
          {pillars.map((pillar) => {
            const active = pillar === selectedPillar;
            return (
              <button
                key={pillar}
                type="button"
                onClick={() => setSelectedPillar(pillar)}
                className={
                  active
                    ? "rounded-full bg-ink px-3.5 py-1.5 text-xs font-medium text-white transition"
                    : "rounded-full border border-line bg-surface px-3.5 py-1.5 text-xs font-medium text-ink-soft transition hover:border-line-strong hover:text-ink"
                }
              >
                {pillar}
              </button>
            );
          })}
        </div>
      )}

      <div className="grid gap-5 md:grid-cols-2">
        {visible.map((post) => {
          const isExpanded = !!expanded[post.slug];
          const isLong = post.content.length > 340;
          const preview = isExpanded || !isLong ? post.content : `${post.content.slice(0, 340).trimEnd()}…`;

          return (
            <article
              key={post.slug}
              className="flex flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition hover:border-line-strong"
            >
              {post.imageUrl && (
                <div className="relative h-48 w-full overflow-hidden border-b border-line bg-[#eeece6]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={post.imageUrl}
                    alt={post.title}
                    loading="lazy"
                    className="h-full w-full object-cover"
                  />
                  <span className="absolute right-3 top-3 rounded-full bg-ink/80 px-2.5 py-0.5 text-[11px] font-medium text-white backdrop-blur-sm">
                    {post.mediaKind}
                  </span>
                </div>
              )}

              <div className="flex flex-1 flex-col p-5">
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-ink-faint">
                  <span className="rounded-full bg-accent-soft px-2.5 py-0.5 font-medium text-accent">
                    {post.pillar}
                  </span>
                  <span className="rounded-full bg-[#efede8] px-2.5 py-0.5 font-medium text-ink-soft">
                    {post.format}
                  </span>
                  <span className="ml-auto tabular-nums">{formatShortDate(post.publishedDate)}</span>
                </div>

                <h3 className="mt-3 font-serif text-lg leading-snug text-ink">{post.title}</h3>

                <p className="prose-post mt-3 flex-1 text-[13.5px] leading-relaxed text-ink-soft">{preview}</p>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3.5 text-xs">
                  <div className="flex items-center gap-3">
                    {isLong && (
                      <button
                        type="button"
                        onClick={() => setExpanded((prev) => ({ ...prev, [post.slug]: !prev[post.slug] }))}
                        className="font-medium text-ink hover:text-accent"
                      >
                        {isExpanded ? "Show less" : "Read full post"}
                      </button>
                    )}
                    <span className="text-ink-faint tabular-nums">{post.wordCount} words</span>
                  </div>

                  <div className="flex items-center gap-3">
                    {post.carouselPdfUrl && (
                      <a
                        href={post.carouselPdfUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-medium text-good hover:underline"
                      >
                        Carousel PDF ↗
                      </a>
                    )}
                    {post.postUrl && (
                      <a
                        href={post.postUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-medium text-accent hover:underline"
                      >
                        View on LinkedIn ↗
                      </a>
                    )}
                  </div>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
