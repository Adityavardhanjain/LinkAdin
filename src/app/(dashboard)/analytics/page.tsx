import { requireUser } from "@/lib/auth";
import { formatDate } from "@/lib/dates";
import { POST_FORMATS, type ContentPillar, type PostMetrics, type PublishedPost } from "@/lib/types";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { DataSourceBadge } from "@/components/badges";
import { Badge, Card, CardBody, CardHeader, EmptyState, ExternalLink, Field, Input, Notice, PageHeader, Stat, Textarea } from "@/components/ui";
import { addManualMetricsAction, importAnalyticsCsvAction, importAnalyticsXlsxAction } from "@/app/actions/analytics";
import { learnNowAction } from "@/app/actions/pipeline";
import type { ClickStats } from "@/server/services/publishing/click-tracker";

export const metadata = { title: "Analytics" };

type Agg = { posts: number; measured: number; withImpr: number; impressions: number; engagements: number };

function mediaKindLabel(meta: Record<string, unknown> | null | undefined): string {
  if (!meta) return "Card";
  const car = meta.carousel as { pdf_url?: string } | undefined;
  if (car?.pdf_url) return "Carousel";
  const origin = String(meta.image_origin ?? "");
  if (["primary_source", "editorial_photo", "editorial_illustration", "manual"].includes(origin)) return "Photo";
  if (origin === "fallback_poster") return "Card";
  return "Card";
}

function formatIstWeekdayTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-GB", {
    timeZone: "Asia/Kolkata",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }) + " IST";
}

function hasMetrics(m: PostMetrics | undefined): boolean {
  if (!m) return false;
  return [m.impressions, m.reactions, m.comments, m.reposts, m.members_reached].some((v) => typeof v === "number");
}

function engagementRate(m: PostMetrics | undefined): number | null {
  if (!m || !m.impressions) return null;
  const parts = [m.reactions, m.comments, m.reposts];
  if (parts.every((p) => p === null)) return null;
  return (parts.reduce<number>((a, b) => a + (b ?? 0), 0) / m.impressions) * 100;
}

const n = (v: number | null | undefined) => (v === null || v === undefined ? <span className="text-ink-faint">—</span> : v.toLocaleString());

export default async function AnalyticsPage() {
  const { db } = await requireUser();
  const [{ data: posts }, { data: metrics }, { data: drafts }, { data: pillars }, { data: prefs }] = await Promise.all([
    db.from("published_posts").select("*").order("published_at", { ascending: false }).limit(1000),
    db.from("post_metrics").select("*").order("captured_at", { ascending: false }),
    db.from("drafts").select("id, generation_meta").eq("status", "published").limit(1000),
    db.from("content_pillars").select("id, name"),
    db.from("user_preferences").select("timezone").single(),
  ]);
  const tz = prefs?.timezone ?? "UTC";
  const latest = new Map<string, PostMetrics>();
  for (const m of (metrics ?? []) as PostMetrics[]) if (!latest.has(m.published_post_id)) latest.set(m.published_post_id, m);

  const clicksByDraft = new Map<string, ClickStats>();
  const metaByDraft = new Map<string, Record<string, unknown>>();
  for (const d of drafts ?? []) {
    const gm = (d.generation_meta as Record<string, unknown> | null) ?? null;
    if (gm) metaByDraft.set(d.id as string, gm);
    const cs = (gm?.click_stats as ClickStats | undefined);
    if (cs) clicksByDraft.set(d.id as string, cs);
  }

  const ps = (posts ?? []) as PublishedPost[];
  const unmeasuredPosts = ps.filter((p) => !hasMetrics(latest.get(p.id)));
  const measuredCount = ps.length - unmeasuredPosts.length;
  const pillarName = new Map(((pillars ?? []) as Pick<ContentPillar, "id" | "name">[]).map((p) => [p.id, p.name]));
  const formatLabel = new Map(POST_FORMATS.map((f) => [f.value as string, f.label]));

  const group = (key: (p: PublishedPost) => string) => {
    const out = new Map<string, Agg>();
    for (const p of ps) {
      const k = key(p);
      const a = out.get(k) ?? { posts: 0, measured: 0, withImpr: 0, impressions: 0, engagements: 0 };
      a.posts++;
      const m = latest.get(p.id);
      if (hasMetrics(m)) {
        a.measured++;
        a.engagements += (m?.reactions ?? 0) + (m?.comments ?? 0) + (m?.reposts ?? 0);
      }
      if (m?.impressions) {
        a.withImpr++;
        a.impressions += m.impressions;
      }
      out.set(k, a);
    }
    return [...out.entries()].sort((a, b) => b[1].posts - a[1].posts);
  };
  const byPillar = group((p) => (p.pillar_id ? pillarName.get(p.pillar_id) ?? "Unknown" : "Unassigned"));
  const byFormat = group((p) => (p.format ? formatLabel.get(p.format) ?? p.format : "Unknown"));

  const withImpr = ps.filter((p) => latest.get(p.id)?.impressions);
  const totalImpr = withImpr.reduce((a, p) => a + (latest.get(p.id)!.impressions ?? 0), 0);
  const totalReactions = ps.reduce((a, p) => a + (latest.get(p.id)?.reactions ?? 0), 0);
  const totalComments = ps.reduce((a, p) => a + (latest.get(p.id)?.comments ?? 0), 0);
  const totalReposts = ps.reduce((a, p) => a + (latest.get(p.id)?.reposts ?? 0), 0);
  const rates = ps.map((p) => engagementRate(latest.get(p.id))).filter((r): r is number => r !== null);

  return (
    <>
      <PageHeader
        title="Analytics"
        description="Impressions, reactions, comments, and reposts are the primary performance signal for learning."
      />

      <div className="mb-6 space-y-4">
        <Notice tone={unmeasuredPosts.length > 0 ? "warn" : "neutral"} title={unmeasuredPosts.length > 0 ? `${unmeasuredPosts.length} published post${unmeasuredPosts.length === 1 ? " needs" : "s need"} metrics` : "Why manual or CSV metrics matter"}>
          Published posts intentionally omit external URLs from the post body, so <code className="font-mono">/go/…</code> shortlink clicks are not generated on URL-free posts. Enter <strong>impressions, reactions, comments, and reposts</strong> below (or paste a LinkedIn Top Posts CSV export) — until measured posts exist, the learning loop will never overwrite your voice description or target length.
        </Notice>

        {unmeasuredPosts.length > 0 && (
          <Card>
            <CardHeader
              title="Log metrics for published posts"
              subtitle="Enter numbers from LinkedIn on posts published 24h+ ago so the learner has real engagement data"
            />
            <ul className="divide-y divide-line">
              {unmeasuredPosts.slice(0, 5).map((p) => (
                <li key={p.id} id={`post-${p.id}`} className="px-5 py-3.5">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <p className="line-clamp-1 text-sm font-medium text-ink">{p.content.split("\n")[0]}</p>
                    <span className="text-xs text-ink-faint">
                      {formatDate(p.published_at, tz)}
                      {p.post_url && (
                        <>
                          {" · "}
                          <ExternalLink href={p.post_url}>Open on LinkedIn</ExternalLink>
                        </>
                      )}
                    </span>
                  </div>
                  <ActionForm action={addManualMetricsAction} hidden={{ publishedPostId: p.id }} className="grid grid-cols-2 gap-2 sm:grid-cols-5" resetOnSuccess>
                    <Input name="impressions" inputMode="numeric" placeholder="Impressions" className="h-8 text-xs" />
                    <Input name="reactions" inputMode="numeric" placeholder="Reactions" className="h-8 text-xs" />
                    <Input name="comments" inputMode="numeric" placeholder="Comments" className="h-8 text-xs" />
                    <Input name="reposts" inputMode="numeric" placeholder="Reposts" className="h-8 text-xs" />
                    <SubmitButton size="sm" variant="primary" className="h-8 w-full">
                      Save metrics
                    </SubmitButton>
                  </ActionForm>
                </li>
              ))}
            </ul>
          </Card>
        )}

        <div className="grid gap-4 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader title="Import LinkedIn Analytics (.xlsx or CSV)" subtitle="Upload your LinkedIn → Analytics → Content → Export .xlsx file, or paste CSV rows" />
            <CardBody className="space-y-5">
              <ActionForm action={importAnalyticsXlsxAction} className="flex flex-wrap items-end gap-3 border-b border-line pb-4" resetOnSuccess>
                <div className="min-w-[220px] flex-1">
                  <Field label="LinkedIn Analytics Export (.xlsx)">
                    <input
                      type="file"
                      name="file"
                      accept=".xlsx"
                      className="block w-full text-xs text-ink-soft file:mr-3 file:rounded-md file:border file:border-line file:bg-surface file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-ink hover:file:bg-stone-50"
                    />
                  </Field>
                </div>
                <SubmitButton size="sm" variant="primary" pendingText="Importing XLSX…">
                  Upload &amp; import XLSX
                </SubmitButton>
              </ActionForm>
              <ActionForm action={importAnalyticsCsvAction} className="space-y-2" resetOnSuccess>
                <Field label="Or paste CSV / TSV rows">
                  <Textarea
                    name="csv"
                    rows={2}
                    placeholder={"Post URL,Impressions,Reactions,Comments,Reposts\nhttps://www.linkedin.com/feed/update/urn:li:share:7534101551699619840/,1420,38,6,9"}
                    className="font-mono text-xs"
                  />
                </Field>
                <SubmitButton size="sm" variant="secondary" pendingText="Importing…">
                  Import CSV metrics
                </SubmitButton>
              </ActionForm>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Learning loop" subtitle={`${measuredCount}/${ps.length} published posts measured`} />
            <CardBody className="space-y-3 text-xs text-ink-soft">
              <p>
                Uses recorded impressions, reactions, comments, and reposts alongside your manual draft edits. Voice and target length are only adjusted once 3+ measured posts exist.
              </p>
              <ActionForm action={learnNowAction}>
                <SubmitButton size="sm" variant="secondary" className="w-full" pendingText="Running learning pass…">
                  Run learning pass now
                </SubmitButton>
              </ActionForm>
            </CardBody>
          </Card>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Measured posts" value={`${measuredCount} / ${ps.length}`} hint={unmeasuredPosts.length ? `${unmeasuredPosts.length} awaiting entry` : "All posts measured"} />
        <Stat
          label="Impressions"
          value={withImpr.length ? totalImpr.toLocaleString() : "—"}
          hint={rates.length ? `Median ${median(rates).toFixed(2)}% eng. rate` : "Enter manually or via CSV"}
        />
        <Stat label="Reactions" value={measuredCount ? totalReactions.toLocaleString() : "—"} hint={measuredCount ? `${(totalReactions / measuredCount).toFixed(1)} avg / measured post` : "No metrics yet"} />
        <Stat label="Comments & reposts" value={measuredCount ? `${totalComments} · ${totalReposts}` : "—"} hint="Comments · Reposts" />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        {[{ title: "By content pillar", rows: byPillar }, { title: "By post format", rows: byFormat }].map((g) => (
          <Card key={g.title}>
            <CardHeader title={g.title} />
            <CardBody>
              {g.rows.length ? (
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-ink-faint">
                    <tr>
                      <th className="pb-2 font-medium" />
                      <th className="pb-2 text-right font-medium">Posts</th>
                      <th className="pb-2 text-right font-medium">Avg engagements</th>
                      <th className="pb-2 text-right font-medium">Avg impr.</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {g.rows.map(([k, a]) => (
                      <tr key={k}>
                        <td className="py-2 text-ink">{k}</td>
                        <td className="py-2 text-right tabular-nums">{a.posts}</td>
                        <td className="py-2 text-right tabular-nums">{a.measured ? (a.engagements / a.measured).toFixed(1) : <span className="text-ink-faint">—</span>}</td>
                        <td className="py-2 text-right tabular-nums">{a.withImpr ? Math.round(a.impressions / a.withImpr).toLocaleString() : <span className="text-ink-faint">—</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="text-sm text-ink-faint">No published posts yet.</p>
              )}
            </CardBody>
          </Card>
        ))}
      </div>

      <Card className="mt-6">
        <CardHeader title="All published posts" subtitle="Primary metrics: impressions, reactions, comments, and reposts." />
        {ps.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] text-sm">
              <thead className="border-b border-line text-left text-xs text-ink-faint">
                <tr>
                  <th className="px-5 py-2 font-medium">Post</th>
                  <th className="px-2 py-2 font-medium">Media</th>
                  <th className="px-2 py-2 text-right font-medium">Impr.</th>
                  <th className="px-2 py-2 text-right font-medium">Reactions</th>
                  <th className="px-2 py-2 text-right font-medium">Comments</th>
                  <th className="px-2 py-2 text-right font-medium">Reposts</th>
                  <th className="px-2 py-2 text-right font-medium">Eng. rate</th>
                  <th className="px-2 py-2 text-right font-medium">Legacy clicks</th>
                  <th className="px-2 py-2 font-medium">Source</th>
                  <th className="px-5 py-2 font-medium">Metrics</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {ps.map((p) => {
                  const m = latest.get(p.id);
                  const cs = p.draft_id ? clicksByDraft.get(p.draft_id) : undefined;
                  const meta = p.draft_id ? metaByDraft.get(p.draft_id) : undefined;
                  const er = engagementRate(m);
                  const measured = hasMetrics(m);
                  return (
                    <tr key={p.id} id={!measured ? undefined : `post-${p.id}`} className="align-top">
                      <td className="max-w-[280px] px-5 py-3">
                        <p className="line-clamp-2 text-ink">{p.content.split("\n")[0]}</p>
                        <p className="mt-0.5 text-xs text-ink-faint">
                          {formatIstWeekdayTime(p.published_at)} · {p.method === "api" ? "API" : "manual"}
                          {p.post_url && (
                            <>
                              {" · "}
                              <ExternalLink href={p.post_url}>open</ExternalLink>
                            </>
                          )}
                        </p>
                      </td>
                      <td className="px-2 py-3 text-xs text-ink-soft">{mediaKindLabel(meta)}</td>
                      <td className="px-2 py-3 text-right tabular-nums">{n(m?.impressions)}</td>
                      <td className="px-2 py-3 text-right font-medium tabular-nums text-ink">{n(m?.reactions)}</td>
                      <td className="px-2 py-3 text-right tabular-nums">{n(m?.comments)}</td>
                      <td className="px-2 py-3 text-right tabular-nums">{n(m?.reposts)}</td>
                      <td className="px-2 py-3 text-right tabular-nums text-ink-soft">{er !== null ? `${er.toFixed(2)}%` : <span className="text-ink-faint">—</span>}</td>
                      <td className="px-2 py-3 text-right tabular-nums text-ink-faint">{cs?.unique_clicks ? cs.unique_clicks : "—"}</td>
                      <td className="px-2 py-3">
                        {m ? <DataSourceBadge source={m.data_source} notes={m.notes} /> : <Badge tone="warn">Unmeasured</Badge>}
                      </td>
                      <td className="px-5 py-3">
                        <details>
                          <summary className="cursor-pointer text-xs font-medium text-accent">
                            {measured ? "Update" : "Enter metrics"}
                          </summary>
                          <ActionForm action={addManualMetricsAction} hidden={{ publishedPostId: p.id }} className="mt-2 grid w-56 grid-cols-2 gap-1.5" resetOnSuccess>
                            {[
                              ["impressions", "Impressions", m?.impressions],
                              ["members_reached", "Members reached", m?.members_reached],
                              ["reactions", "Reactions", m?.reactions],
                              ["comments", "Comments", m?.comments],
                              ["reposts", "Reposts", m?.reposts],
                              ["profile_views", "Profile views", m?.profile_views],
                            ].map(([k, label, cur]) => (
                              <Input
                                key={String(k)}
                                name={String(k)}
                                inputMode="numeric"
                                defaultValue={typeof cur === "number" ? String(cur) : ""}
                                placeholder={String(label)}
                                className="h-7 text-xs"
                              />
                            ))}
                            <div className="col-span-2">
                              <SubmitButton size="sm" variant="primary" className="w-full">
                                Save
                              </SubmitButton>
                            </div>
                          </ActionForm>
                        </details>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <CardBody>
            <EmptyState title="Nothing published yet" description="Published posts will appear here so you can log impressions, reactions, comments, and reposts." />
          </CardBody>
        )}
      </Card>
    </>
  );
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
