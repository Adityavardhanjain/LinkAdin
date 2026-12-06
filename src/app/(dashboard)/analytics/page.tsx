import { requireUser } from "@/lib/auth";
import { formatDate } from "@/lib/dates";
import { POST_FORMATS, type ContentPillar, type PostMetrics, type PublishedPost } from "@/lib/types";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { DataSourceBadge } from "@/components/badges";
import { Badge, Card, CardBody, CardHeader, EmptyState, ExternalLink, Field, Input, Notice, PageHeader, Stat, Textarea } from "@/components/ui";
import { addManualMetricsAction, importAnalyticsCsvAction } from "@/app/actions/analytics";
import { learnNowAction } from "@/app/actions/pipeline";
import type { ClickStats } from "@/server/services/publishing/click-tracker";

export const metadata = { title: "Analytics" };

type Agg = { posts: number; uniqueClicks: number; totalClicks: number; withImpr: number; impressions: number; engagements: number };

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
  for (const d of drafts ?? []) {
    const cs = ((d.generation_meta as Record<string, unknown> | null)?.click_stats as ClickStats | undefined);
    if (cs) clicksByDraft.set(d.id as string, cs);
  }

  const ps = (posts ?? []) as PublishedPost[];
  const pillarName = new Map(((pillars ?? []) as Pick<ContentPillar, "id" | "name">[]).map((p) => [p.id, p.name]));
  const formatLabel = new Map(POST_FORMATS.map((f) => [f.value as string, f.label]));

  const group = (key: (p: PublishedPost) => string) => {
    const out = new Map<string, Agg>();
    for (const p of ps) {
      const k = key(p);
      const a = out.get(k) ?? { posts: 0, uniqueClicks: 0, totalClicks: 0, withImpr: 0, impressions: 0, engagements: 0 };
      a.posts++;
      const cs = p.draft_id ? clicksByDraft.get(p.draft_id) : undefined;
      a.uniqueClicks += cs?.unique_clicks ?? 0;
      a.totalClicks += cs?.total_clicks ?? 0;
      const m = latest.get(p.id);
      if (m?.impressions) {
        a.withImpr++;
        a.impressions += m.impressions;
        a.engagements += (m.reactions ?? 0) + (m.comments ?? 0) + (m.reposts ?? 0);
      }
      out.set(k, a);
    }
    return [...out.entries()].sort((a, b) => b[1].posts - a[1].posts);
  };
  const byPillar = group((p) => (p.pillar_id ? pillarName.get(p.pillar_id) ?? "Unknown" : "Unassigned"));
  const byFormat = group((p) => (p.format ? formatLabel.get(p.format) ?? p.format : "Unknown"));

  const totalUniqueClicks = ps.reduce((a, p) => a + ((p.draft_id ? clicksByDraft.get(p.draft_id)?.unique_clicks : 0) ?? 0), 0);
  const totalClicks = ps.reduce((a, p) => a + ((p.draft_id ? clicksByDraft.get(p.draft_id)?.total_clicks : 0) ?? 0), 0);
  const withImpr = ps.filter((p) => latest.get(p.id)?.impressions);
  const totalImpr = withImpr.reduce((a, p) => a + (latest.get(p.id)!.impressions ?? 0), 0);
  const rates = ps.map((p) => engagementRate(latest.get(p.id))).filter((r): r is number => r !== null);

  return (
    <>
      <PageHeader title="Analytics" description="Automatic first-party reader click tracking on every post — zero extra LinkedIn API permissions required." />

      <div className="mb-6 space-y-4">
        <Notice tone="good" title="Automatic first-party click analytics active">
          Every new published post routes its source link(s) through your own <code className="font-mono">/go/…</code> redirect, filtering out bots (including <code className="font-mono">LinkedInBot</code>) and automatically counting <strong>unique human readers</strong> and <strong>total clicks</strong>. Every Sunday at 20:00 IST, all historical posts are analyzed together to evolve your writing prompts automatically.
        </Notice>

        <div className="grid gap-4 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader title="Optional: Bulk paste LinkedIn impressions/likes/reposts" subtitle="If you ever export Top Posts CSV from LinkedIn, paste it here to blend impressions/reposts with click tracking" />
            <CardBody>
              <ActionForm action={importAnalyticsCsvAction} className="space-y-2" resetOnSuccess>
                <Field label="CSV / TSV rows">
                  <Textarea
                    name="csv"
                    rows={2}
                    placeholder={"Post URL,Impressions,Reactions,Comments,Reposts\nhttps://www.linkedin.com/feed/update/urn:li:share:7534101551699619840/,1420,38,6,9"}
                    className="font-mono text-xs"
                  />
                </Field>
                <SubmitButton size="sm" variant="secondary" pendingText="Importing…">
                  Import metrics
                </SubmitButton>
              </ActionForm>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="All-time prompt evolution" subtitle="Runs automatically every Sunday at 20:00 IST" />
            <CardBody className="space-y-3 text-xs text-ink-soft">
              <p>
                Analyzes <strong>all</strong> historical published posts using automatic reader clicks (plus any impressions/reposts) and auto-updates your prompt rules, voice, and preferred formats.
              </p>
              <ActionForm action={learnNowAction}>
                <SubmitButton size="sm" variant="primary" className="w-full" pendingText="Analyzing all-time data…">
                  Analyze all-time data &amp; update prompts now
                </SubmitButton>
              </ActionForm>
            </CardBody>
          </Card>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Published posts" value={ps.length} hint="All-time" />
        <Stat label="Unique reader clicks" value={totalUniqueClicks.toLocaleString()} hint={`${totalClicks.toLocaleString()} total clicks (automatic)`} />
        <Stat label="Avg clicks / post" value={ps.length ? (totalUniqueClicks / ps.length).toFixed(1) : "—"} hint="Bot-filtered human readers" />
        <Stat
          label="Impressions"
          value={withImpr.length ? totalImpr.toLocaleString() : "—"}
          hint={rates.length ? `Median ${median(rates).toFixed(2)}% eng. rate` : "Optional (CSV/API)"}
        />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        {[{ title: "By content pillar (all-time)", rows: byPillar }, { title: "By post format (all-time)", rows: byFormat }].map((g) => (
          <Card key={g.title}>
            <CardHeader title={g.title} />
            <CardBody>
              {g.rows.length ? (
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-ink-faint">
                    <tr>
                      <th className="pb-2 font-medium" />
                      <th className="pb-2 text-right font-medium">Posts</th>
                      <th className="pb-2 text-right font-medium">Avg clicks</th>
                      <th className="pb-2 text-right font-medium">Avg impr.</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {g.rows.map(([k, a]) => (
                      <tr key={k}>
                        <td className="py-2 text-ink">{k}</td>
                        <td className="py-2 text-right tabular-nums">{a.posts}</td>
                        <td className="py-2 text-right tabular-nums">{(a.uniqueClicks / a.posts).toFixed(1)}</td>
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
        <CardHeader title="All published posts" subtitle="Unique clicks & total clicks are tracked automatically via /go shortlinks." />
        {ps.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] text-sm">
              <thead className="border-b border-line text-left text-xs text-ink-faint">
                <tr>
                  <th className="px-5 py-2 font-medium">Post</th>
                  <th className="px-2 py-2 text-right font-medium">Unique clicks</th>
                  <th className="px-2 py-2 text-right font-medium">Total clicks</th>
                  <th className="px-2 py-2 text-right font-medium">Impr.</th>
                  <th className="px-2 py-2 text-right font-medium">Likes</th>
                  <th className="px-2 py-2 text-right font-medium">Comm.</th>
                  <th className="px-2 py-2 text-right font-medium">Reposts</th>
                  <th className="px-2 py-2 font-medium">Tracking</th>
                  <th className="px-5 py-2 font-medium">Optional manual</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {ps.map((p) => {
                  const m = latest.get(p.id);
                  const cs = p.draft_id ? clicksByDraft.get(p.draft_id) : undefined;
                  return (
                    <tr key={p.id} className="align-top">
                      <td className="max-w-[280px] px-5 py-3">
                        <p className="line-clamp-2 text-ink">{p.content.split("\n")[0]}</p>
                        <p className="mt-0.5 text-xs text-ink-faint">
                          {formatDate(p.published_at, tz)} · {p.method === "api" ? "API" : "manual"}
                          {p.post_url && (
                            <>
                              {" · "}
                              <ExternalLink href={p.post_url}>open</ExternalLink>
                            </>
                          )}
                        </p>
                      </td>
                      <td className="px-2 py-3 text-right font-medium tabular-nums text-ink">{cs?.unique_clicks ?? 0}</td>
                      <td className="px-2 py-3 text-right tabular-nums">{cs?.total_clicks ?? 0}</td>
                      <td className="px-2 py-3 text-right tabular-nums">{n(m?.impressions)}</td>
                      <td className="px-2 py-3 text-right tabular-nums">{n(m?.reactions)}</td>
                      <td className="px-2 py-3 text-right tabular-nums">{n(m?.comments)}</td>
                      <td className="px-2 py-3 text-right tabular-nums">{n(m?.reposts)}</td>
                      <td className="px-2 py-3">
                        <div className="flex flex-wrap gap-1">
                          <Badge tone="good" title="First-party /go shortlink click tracking">Auto clicks</Badge>
                          {m && <DataSourceBadge source={m.data_source} />}
                        </div>
                      </td>
                      <td className="px-5 py-3">
                        <details>
                          <summary className="cursor-pointer text-xs text-accent">Add</summary>
                          <ActionForm action={addManualMetricsAction} hidden={{ publishedPostId: p.id }} className="mt-2 grid w-56 grid-cols-2 gap-1.5" resetOnSuccess>
                            {[
                              ["impressions", "Impressions"],
                              ["members_reached", "Members reached"],
                              ["reactions", "Reactions"],
                              ["comments", "Comments"],
                              ["reposts", "Reposts"],
                              ["profile_views", "Profile views"],
                            ].map(([k, label]) => (
                              <Input key={k} name={k} inputMode="numeric" placeholder={label} className="h-7 text-xs" />
                            ))}
                            <div className="col-span-2">
                              <SubmitButton size="sm" className="w-full">Save</SubmitButton>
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
            <EmptyState title="Nothing published yet" description="Published posts and their automatic click analytics will appear here." />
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
