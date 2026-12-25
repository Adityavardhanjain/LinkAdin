import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { daysAgoIso, formatDate, relativeTime, startOfDayInTz } from "@/lib/dates";
import type { Draft, PostMetrics, PublishedPost, ResearchRun, Topic } from "@/lib/types";
import { addManualMetricsAction } from "@/app/actions/analytics";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { DraftStatusBadge, TopicStatusBadge } from "@/components/badges";
import { PipelineControls } from "@/components/pipeline-controls";
import { Badge, Card, CardBody, CardHeader, EmptyState, ExternalLink, Input, LinkButton, PageHeader, ScoreBadge, Stat } from "@/components/ui";

export const metadata = { title: "Overview" };

const RUN_LABEL: Record<string, string> = {
  collect: "Collection", rank: "Ranking", dossier: "Research", generate: "Drafting", evaluate: "QA", publish: "Publishing", analytics: "Analytics", learn: "Learning",
};

export default async function OverviewPage() {
  const { db } = await requireUser();
  const { data: prefs } = await db.from("user_preferences").select("timezone, eligibility_threshold, target_posts_per_week, require_human_approval").single();
  const tz = prefs?.timezone ?? "UTC";
  const threshold = prefs?.eligibility_threshold ?? 80;
  const autopilot = prefs?.require_human_approval === false;
  const today = startOfDayInTz(new Date(), tz).toISOString();
  const weekAgo = daysAgoIso(7);

  const [runs, topicsToday, topicsWeek, best, pending, scheduledQueue, published, publishedDrafts, metrics, publishedWeek] = await Promise.all([
    db.from("research_runs").select("*").gte("started_at", today).order("started_at", { ascending: false }).limit(12),
    db.from("topics").select("id", { count: "exact", head: true }).gte("discovered_at", today),
    db.from("topics").select("id", { count: "exact", head: true }).gte("discovered_at", weekAgo),
    db
      .from("topics")
      .select("id, title, source_name, total_score, status, eligible, published_at")
      .gte("discovered_at", weekAgo)
      .not("status", "in", "(duplicate,rejected,archived)")
      .not("total_score", "is", null)
      .order("total_score", { ascending: false })
      .limit(6),
    db.from("drafts").select("id, title, quality_score, created_at, status, format").eq("status", "pending_review").order("created_at", { ascending: false }).limit(5),
    db.from("publishing_schedule").select("id, draft_id, scheduled_for, draft:drafts(title, quality_score)").eq("status", "scheduled").order("scheduled_for", { ascending: true }).limit(5),
    db.from("published_posts").select("*").order("published_at", { ascending: false }).limit(5),
    db.from("drafts").select("id, generation_meta").eq("status", "published").limit(500),
    db.from("post_metrics").select("*").order("captured_at", { ascending: false }),
    db.from("published_posts").select("id", { count: "exact", head: true }).gte("published_at", weekAgo),
  ]);

  let totalUniqueClicks = 0;
  for (const d of publishedDrafts.data ?? []) {
    const cs = ((d.generation_meta as Record<string, unknown> | null)?.click_stats as { unique_clicks?: number } | undefined);
    totalUniqueClicks += cs?.unique_clicks ?? 0;
  }

  const twoWeeksAgo = daysAgoIso(14);
  const recentPublished = await db
    .from("published_posts")
    .select("*")
    .gte("published_at", twoWeeksAgo)
    .order("published_at", { ascending: false })
    .limit(10);

  const runRows = (runs.data ?? []) as ResearchRun[];
  const latestByPost = new Map<string, PostMetrics>();
  for (const m of (metrics.data ?? []) as PostMetrics[]) if (!latestByPost.has(m.published_post_id)) latestByPost.set(m.published_post_id, m);
  const unmeasuredRecent = ((recentPublished.data ?? []) as PublishedPost[]).filter((p) => !latestByPost.has(p.id));
  const latest = [...latestByPost.values()];
  const sum = (k: keyof PostMetrics) => {
    const vals = latest.map((m) => m[k]).filter((v): v is number => typeof v === "number");
    return vals.length ? vals.reduce((a, b) => a + b, 0) : null;
  };
  const impressions = sum("impressions");
  const engagements = [sum("reactions"), sum("comments"), sum("reposts")].reduce<number | null>((a, b) => (b === null ? a : (a ?? 0) + b), null);

  return (
    <>
      <PageHeader
        title="Good to see you."
        description={`Quality over frequency. Your target is ${prefs?.target_posts_per_week ?? 2} excellent posts a week — and a day with zero drafts is a perfectly good day.`}
        actions={<LinkButton href="/research" variant="primary">Open research feed</LinkButton>}
      />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Topics discovered today" value={topicsToday.count ?? 0} hint={`${topicsWeek.count ?? 0} this week`} />
        {autopilot ? (
          <Stat label="Scheduled queue" value={scheduledQueue.data?.length ?? 0} hint={`Full autopilot ON (${(prefs?.target_posts_per_week ?? 5) <= 3 ? "Tue/Wed/Thu 10:00 IST" : "Mon–Fri 10:00 IST"})`} />
        ) : (
          <Stat label="Drafts awaiting approval" value={pending.data?.length ?? 0} hint="Manual approval ON" />
        )}
        <Stat label="Published this week" value={publishedWeek.count ?? 0} hint={`Target: ${prefs?.target_posts_per_week ?? 5}/week`} />
        <Stat
          label={impressions === null && engagements !== null ? "All-time engagements" : "All-time impressions"}
          value={
            impressions === null
              ? engagements === null
                ? "—"
                : engagements.toLocaleString()
              : impressions.toLocaleString()
          }
          hint={
            impressions === null
              ? engagements === null
                ? "Enter post metrics below or on Analytics"
                : "Auto-synced reactions & comments · upload .xlsx on Analytics for impressions"
              : `${engagements?.toLocaleString() ?? "—"} engagements${totalUniqueClicks > 0 ? ` · ${totalUniqueClicks.toLocaleString()} legacy clicks` : ""}`
          }
        />
      </div>

      {unmeasuredRecent.length > 0 && (
        <Card className="mt-6">
          <CardHeader
            title="Metrics needed"
            subtitle="Quickly log impressions, reactions, comments, and reposts from your last 14 days so the optimizer can learn"
            action={<Badge tone="warn">{unmeasuredRecent.length} unmeasured</Badge>}
          />
          <ul className="divide-y divide-line">
            {unmeasuredRecent.slice(0, 4).map((p) => (
              <li key={p.id} className="px-5 py-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <p className="line-clamp-1 text-sm font-medium text-ink">{p.content.split("\n")[0]}</p>
                  <span className="text-xs text-ink-faint">
                    {formatDate(p.published_at, tz, true)}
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

      <div className="mt-6 grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader title="Best-ranked topics" subtitle={`Last 7 days · eligibility threshold ${threshold}`} action={<Link href="/research" className="text-xs text-accent">View all</Link>} />
          {best.data?.length ? (
            <ul className="divide-y divide-line">
              {(best.data as Topic[]).map((t) => (
                <li key={t.id} className="flex items-center gap-3 px-5 py-3">
                  <ScoreBadge score={t.total_score} threshold={threshold} />
                  <div className="min-w-0 flex-1">
                    <Link href={`/research/${t.id}`} className="line-clamp-1 text-sm font-medium text-ink hover:text-accent">
                      {t.title}
                    </Link>
                    <p className="text-xs text-ink-faint">
                      {t.source_name} · {formatDate(t.published_at, tz)}
                    </p>
                  </div>
                  <TopicStatusBadge status={t.status} />
                </li>
              ))}
            </ul>
          ) : (
            <CardBody>
              <EmptyState title="No ranked topics yet" description="Run collection and ranking, or wait for the daily n8n workflow." />
            </CardBody>
          )}
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader title="Today's research activity" subtitle={formatDate(new Date().toISOString(), tz)} />
          <CardBody className="space-y-4">
            <PipelineControls compact />
            {runRows.length ? (
              <ul className="space-y-2">
                {runRows.map((r) => (
                  <li key={r.id} className="flex items-start justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <span className="font-medium text-ink">{RUN_LABEL[r.kind] ?? r.kind}</span>{" "}
                      <span className="text-ink-faint">· {r.trigger} · {relativeTime(r.started_at)}</span>
                      <p className="mt-0.5 truncate text-ink-soft">{summarizeStats(r)}</p>
                    </div>
                    <Badge tone={r.status === "succeeded" ? "good" : r.status === "running" ? "accent" : r.status === "partial" ? "warn" : "bad"}>{r.status}</Badge>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-ink-faint">No pipeline runs yet today.</p>
            )}
          </CardBody>
        </Card>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader
            title={autopilot && !pending.data?.length ? "Upcoming scheduled posts" : "Drafts awaiting approval"}
            action={<Link href="/editorial" className="text-xs text-accent">Editorial</Link>}
          />
          {pending.data?.length ? (
            <ul className="divide-y divide-line">
              {(pending.data as Draft[]).map((d) => (
                <li key={d.id} className="flex items-center gap-3 px-5 py-3">
                  <ScoreBadge score={d.quality_score} threshold={threshold} label="QA" />
                  <Link href={`/editorial/${d.id}`} className="line-clamp-1 flex-1 text-sm text-ink hover:text-accent">
                    {d.title}
                  </Link>
                  <span className="text-xs text-ink-faint">{relativeTime(d.created_at)}</span>
                </li>
              ))}
            </ul>
          ) : scheduledQueue.data?.length ? (
            <ul className="divide-y divide-line">
              {scheduledQueue.data.map((s) => {
                const d = (Array.isArray(s.draft) ? s.draft[0] : s.draft) as { title?: string; quality_score?: number | null } | null;
                return (
                  <li key={s.id as string} className="flex items-center gap-3 px-5 py-3">
                    <ScoreBadge score={d?.quality_score} threshold={threshold} label="QA" />
                    <Link href={`/editorial/${s.draft_id}`} className="line-clamp-1 flex-1 text-sm text-ink hover:text-accent">
                      {d?.title ?? "Scheduled post"}
                    </Link>
                    <span className="text-xs text-ink-faint">{formatDate(s.scheduled_for as string, tz, true)}</span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <CardBody>
              <p className="text-sm text-ink-soft">No upcoming drafts queued yet — the morning run will draft and schedule the next weekday post automatically.</p>
            </CardBody>
          )}
        </Card>

        <Card>
          <CardHeader title="Recently published" action={<Link href="/analytics" className="text-xs text-accent">Analytics</Link>} />
          {published.data?.length ? (
            <ul className="divide-y divide-line">
              {(published.data as PublishedPost[]).map((p) => {
                const m = latestByPost.get(p.id);
                return (
                  <li key={p.id} className="px-5 py-3">
                    <div className="flex items-center justify-between gap-3">
                      <p className="line-clamp-1 text-sm text-ink">{p.content.split("\n")[0]}</p>
                      <Badge tone={p.method === "api" ? "good" : "neutral"}>{p.method === "api" ? "via API" : "manual"}</Badge>
                    </div>
                    <p className="mt-0.5 text-xs text-ink-faint">
                      {formatDate(p.published_at, tz)}
                      {m ? (
                        ` · ${m.impressions?.toLocaleString() ?? "—"} impressions · ${m.reactions ?? "—"} reactions (${m.data_source === "linkedin_api" ? "API" : m.notes?.includes("auto_public_meta") ? "auto" : "manual"})`
                      ) : (
                        <>
                          {" · "}
                          <Link href={`/analytics#post-${p.id}`} className="font-medium text-accent hover:underline">
                            Enter metrics →
                          </Link>
                        </>
                      )}
                      {p.post_url && (
                        <>
                          {" · "}
                          <ExternalLink href={p.post_url}>View</ExternalLink>
                        </>
                      )}
                    </p>
                  </li>
                );
              })}
            </ul>
          ) : (
            <CardBody>
              <p className="text-sm text-ink-soft">No published posts yet.</p>
            </CardBody>
          )}
        </Card>
      </div>
      {(pending.data ?? []).length > 0 && (
        <p className="mt-6 text-xs text-ink-faint">
          Tip: drafts flagged <DraftStatusBadge status="qa_failed" /> are listed under Editorial → Held back, with the reasons.
        </p>
      )}
    </>
  );
}

function summarizeStats(r: ResearchRun): string {
  const s = r.stats as Record<string, unknown>;
  if (r.errors?.length && r.status === "failed") return r.errors[0];
  switch (r.kind) {
    case "collect":
      return `${s.inserted ?? 0} new · ${s.duplicates ?? 0} duplicates · ${s.sourcesFailed ?? 0} source errors`;
    case "rank":
      return `${s.considered ?? 0} scored · ${s.assessed ?? 0} assessed · ${s.shortlisted ?? 0} shortlisted`;
    case "dossier":
      return `${s.built ?? 0} dossiers · ${s.eligible ?? 0} eligible`;
    case "generate":
      return s.selected ? `${s.draftsReadyForReview ?? 0} ready · ${s.heldBackByQA ?? 0} held back` : "No topic met the bar";
    case "publish":
      return `${s.published ?? 0} published · ${s.needsAttention ?? 0} need attention`;
    default:
      return Object.entries(s).slice(0, 3).map(([k, v]) => `${k}: ${typeof v === "object" ? "…" : String(v)}`).join(" · ");
  }
}
