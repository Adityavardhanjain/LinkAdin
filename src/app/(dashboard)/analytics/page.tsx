import { requireUser } from "@/lib/auth";
import { formatDate } from "@/lib/dates";
import { POST_FORMATS, type ContentPillar, type PostMetrics, type PublishedPost } from "@/lib/types";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { DataSourceBadge } from "@/components/badges";
import { Card, CardBody, CardHeader, EmptyState, ExternalLink, Field, Input, Notice, PageHeader, Stat, Textarea } from "@/components/ui";
import { addManualMetricsAction, importAnalyticsCsvAction, syncLinkedInAnalyticsNowAction } from "@/app/actions/analytics";
import { learnNowAction } from "@/app/actions/pipeline";
import { getConnectionStatus } from "@/server/services/publishing/tokens";

export const metadata = { title: "Analytics" };

type Agg = { posts: number; withData: number; impressions: number; engagements: number };

function engagementRate(m: PostMetrics | undefined): number | null {
  if (!m || !m.impressions) return null;
  const parts = [m.reactions, m.comments, m.reposts];
  if (parts.every((p) => p === null)) return null;
  return (parts.reduce<number>((a, b) => a + (b ?? 0), 0) / m.impressions) * 100;
}

const n = (v: number | null | undefined) => (v === null || v === undefined ? <span className="text-ink-faint">—</span> : v.toLocaleString());

export default async function AnalyticsPage() {
  const { db, user } = await requireUser();
  const [{ data: posts }, { data: metrics }, { data: pillars }, { data: prefs }, conn] = await Promise.all([
    db.from("published_posts").select("*").order("published_at", { ascending: false }).limit(1000),
    db.from("post_metrics").select("*").order("captured_at", { ascending: false }),
    db.from("content_pillars").select("id, name"),
    db.from("user_preferences").select("timezone").single(),
    getConnectionStatus(user.id),
  ]);
  const tz = prefs?.timezone ?? "UTC";
  const latest = new Map<string, PostMetrics>();
  for (const m of (metrics ?? []) as PostMetrics[]) if (!latest.has(m.published_post_id)) latest.set(m.published_post_id, m);
  const ps = (posts ?? []) as PublishedPost[];
  const pillarName = new Map(((pillars ?? []) as Pick<ContentPillar, "id" | "name">[]).map((p) => [p.id, p.name]));
  const formatLabel = new Map(POST_FORMATS.map((f) => [f.value as string, f.label]));

  const group = (key: (p: PublishedPost) => string) => {
    const out = new Map<string, Agg>();
    for (const p of ps) {
      const k = key(p);
      const a = out.get(k) ?? { posts: 0, withData: 0, impressions: 0, engagements: 0 };
      a.posts++;
      const m = latest.get(p.id);
      if (m?.impressions) {
        a.withData++;
        a.impressions += m.impressions;
        a.engagements += (m.reactions ?? 0) + (m.comments ?? 0) + (m.reposts ?? 0);
      }
      out.set(k, a);
    }
    return [...out.entries()].sort((a, b) => b[1].posts - a[1].posts);
  };
  const byPillar = group((p) => (p.pillar_id ? pillarName.get(p.pillar_id) ?? "Unknown" : "Unassigned"));
  const byFormat = group((p) => (p.format ? formatLabel.get(p.format) ?? p.format : "Unknown"));

  const withData = ps.filter((p) => latest.get(p.id)?.impressions);
  const totalImpr = withData.reduce((a, p) => a + (latest.get(p.id)!.impressions ?? 0), 0);
  const rates = ps.map((p) => engagementRate(latest.get(p.id))).filter((r): r is number => r !== null);
  const apiCount = [...latest.values()].filter((m) => m.data_source === "linkedin_api").length;
  const manualCount = [...latest.values()].filter((m) => m.data_source === "manual").length;

  return (
    <>
      <PageHeader title="Analytics" description="Performance of what you've published. Every number is labelled with where it came from — nothing is estimated or zero-filled." />

      <div className="mb-6 space-y-4">
        {conn.canReadAnalytics ? (
          <Notice tone="good" title="LinkedIn analytics connected">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>Metrics sync daily from LinkedIn&apos;s memberCreatorPostAnalytics API across all your published posts.</span>
              <ActionForm action={syncLinkedInAnalyticsNowAction}>
                <SubmitButton size="sm" pendingText="Syncing…">Sync from LinkedIn now</SubmitButton>
              </ActionForm>
            </div>
          </Notice>
        ) : (
          <Notice tone="warn" title="Why automatic LinkedIn API analytics aren't active yet (and 2 ways to fix it)">
            LinkedIn&apos;s self-serve <em>Share on LinkedIn</em> product only grants <code className="font-mono">w_member_social</code> (posting). Reading post impressions/likes/reposts via API requires LinkedIn&apos;s restricted <strong>Community Management API</strong> (<code className="font-mono">r_member_postAnalytics</code>):
            <ol className="mt-1.5 list-decimal space-y-1 pl-5 text-xs">
              <li>
                <strong>Automatic API sync:</strong> In your <ExternalLink href="https://www.linkedin.com/developers/apps">LinkedIn Developer App</ExternalLink> → <strong>Products</strong> tab, request <strong>Community Management API</strong>. Once LinkedIn approves it, add <code className="font-mono">r_member_postAnalytics</code> to <code className="font-mono">LINKEDIN_SCOPES</code> in Vercel and click <strong>Reconnect</strong> in Settings.
              </li>
              <li>
                <strong>10-second bulk paste (works right now):</strong> On LinkedIn, open your profile → <strong>Analytics → Post impressions → Export</strong>, and paste the Top Posts rows below (or enter numbers inline on any post). Every Sunday (or when you click <strong>Optimize prompts now</strong>), all historical posts are analyzed together to auto-refine your prompts!
              </li>
            </ol>
          </Notice>
        )}

        <div className="grid gap-4 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader title="Bulk import LinkedIn Analytics export" subtitle="Paste CSV or tab-separated rows (Post URL, Impressions, Reactions/Likes, Comments, Reposts)" />
            <CardBody>
              <ActionForm action={importAnalyticsCsvAction} className="space-y-2" resetOnSuccess>
                <Field label="CSV / TSV rows">
                  <Textarea
                    name="csv"
                    rows={3}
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
                Analyzes <strong>all</strong> historical published posts (weighting reposts &amp; likes, format, pillar, length, and opening hooks) and auto-updates your writing prompt rules and preferred formats.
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
        <Stat label="Published posts" value={ps.length} />
        <Stat label="Posts with metrics" value={withData.length} hint={`${apiCount} API · ${manualCount} manual`} />
        <Stat label="Total impressions" value={withData.length ? totalImpr.toLocaleString() : "—"} hint={withData.length ? "Latest snapshot per post" : "Unavailable"} />
        <Stat label="Median engagement rate" value={rates.length ? `${median(rates).toFixed(2)}%` : "—"} hint="(reactions + comments + reposts) / impressions" />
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
                      <th className="pb-2 text-right font-medium">Avg impressions</th>
                      <th className="pb-2 text-right font-medium">Eng. rate</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {g.rows.map(([k, a]) => (
                      <tr key={k}>
                        <td className="py-2 text-ink">{k}</td>
                        <td className="py-2 text-right tabular-nums">{a.posts}</td>
                        <td className="py-2 text-right tabular-nums">{a.withData ? Math.round(a.impressions / a.withData).toLocaleString() : <span className="text-ink-faint">—</span>}</td>
                        <td className="py-2 text-right tabular-nums">{a.impressions ? `${((a.engagements / a.impressions) * 100).toFixed(2)}%` : <span className="text-ink-faint">—</span>}</td>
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
        <CardHeader title="Posts" subtitle="Latest metrics snapshot per post. “—” means unavailable, not zero." />
        {ps.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-sm">
              <thead className="border-b border-line text-left text-xs text-ink-faint">
                <tr>
                  <th className="px-5 py-2 font-medium">Post</th>
                  <th className="px-2 py-2 text-right font-medium">Impr.</th>
                  <th className="px-2 py-2 text-right font-medium">Reach</th>
                  <th className="px-2 py-2 text-right font-medium">React.</th>
                  <th className="px-2 py-2 text-right font-medium">Comm.</th>
                  <th className="px-2 py-2 text-right font-medium">Reposts</th>
                  <th className="px-2 py-2 text-right font-medium">Profile views</th>
                  <th className="px-2 py-2 text-right font-medium">Eng.</th>
                  <th className="px-2 py-2 font-medium">Source</th>
                  <th className="px-5 py-2 font-medium">Enter manually</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {ps.map((p) => {
                  const m = latest.get(p.id);
                  const rate = engagementRate(m);
                  return (
                    <tr key={p.id} className="align-top">
                      <td className="max-w-[260px] px-5 py-3">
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
                      <td className="px-2 py-3 text-right tabular-nums">{n(m?.impressions)}</td>
                      <td className="px-2 py-3 text-right tabular-nums">{n(m?.members_reached)}</td>
                      <td className="px-2 py-3 text-right tabular-nums">{n(m?.reactions)}</td>
                      <td className="px-2 py-3 text-right tabular-nums">{n(m?.comments)}</td>
                      <td className="px-2 py-3 text-right tabular-nums">{n(m?.reposts)}</td>
                      <td className="px-2 py-3 text-right tabular-nums">{n(m?.profile_views)}</td>
                      <td className="px-2 py-3 text-right tabular-nums">{rate === null ? <span className="text-ink-faint">—</span> : `${rate.toFixed(2)}%`}</td>
                      <td className="px-2 py-3">
                        <DataSourceBadge source={m?.data_source ?? null} />
                        {m && <p className="mt-0.5 text-[10px] text-ink-faint">{formatDate(m.captured_at, tz)}</p>}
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
                              <SubmitButton size="sm" className="w-full">Save (manual)</SubmitButton>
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
            <EmptyState title="Nothing published yet" description="Publish (or mark as published) an approved draft to start tracking performance." />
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
