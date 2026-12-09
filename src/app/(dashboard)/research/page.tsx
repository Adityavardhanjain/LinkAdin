import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { daysAgoIso, formatDate } from "@/lib/dates";
import type { ContentPillar, Topic } from "@/lib/types";
import { CredibilityBadge, TopicStatusBadge } from "@/components/badges";
import { PipelineControls } from "@/components/pipeline-controls";
import { TopicQuickActions } from "@/components/topic-actions";
import { Badge, Card, EmptyState, ExternalLink, PageHeader, ScoreBadge, Tabs } from "@/components/ui";
import { GATE_LABELS } from "@/server/services/scoring";

export const metadata = { title: "Research Feed" };
export const maxDuration = 300;

const VIEWS: Record<string, { label: string; statuses: string[] }> = {
  top: { label: "Worth a look", statuses: ["shortlisted", "dossier_ready", "researching", "drafting"] },
  all: { label: "All scored", statuses: ["new", "scored"] },
  saved: { label: "Saved", statuses: ["saved"] },
  below: { label: "Below the bar", statuses: ["ineligible"] },
  drafted: { label: "Drafted", statuses: ["drafted"] },
  rejected: { label: "Rejected", statuses: ["rejected"] },
  duplicates: { label: "Duplicates", statuses: ["duplicate"] },
};

export default async function ResearchPage({ searchParams }: { searchParams: Promise<{ view?: string; pillar?: string; days?: string }> }) {
  const sp = await searchParams;
  const view = sp.view && VIEWS[sp.view] ? sp.view : "top";
  const days = Math.min(90, Math.max(1, Number(sp.days) || 14));
  const { db } = await requireUser();
  const since = daysAgoIso(days);

  let q = db
    .from("topics")
    .select("id, title, url, source_name, source_credibility, published_at, discovered_at, summary, pillar_id, status, total_score, eligible, gate_failures, scoring_rationale, duplicate_reason, llm_assessed, matched_keywords, user_notes")
    .in("status", VIEWS[view].statuses)
    .gte("discovered_at", since)
    .order("total_score", { ascending: false, nullsFirst: false })
    .order("discovered_at", { ascending: false })
    .limit(100);
  if (sp.pillar) q = q.eq("pillar_id", sp.pillar);

  const [{ data: topics, error }, { data: pillars }, { data: prefs }, counts] = await Promise.all([
    q,
    db.from("content_pillars").select("id, name").order("sort_order"),
    db.from("user_preferences").select("eligibility_threshold, timezone").single(),
    Promise.all(
      Object.entries(VIEWS).map(async ([k, v]) => {
        const { count } = await db.from("topics").select("id", { count: "exact", head: true }).in("status", v.statuses).gte("discovered_at", since);
        return [k, count ?? 0] as const;
      }),
    ),
  ]);
  const countMap = Object.fromEntries(counts);
  const pillarName = new Map(((pillars ?? []) as Pick<ContentPillar, "id" | "name">[]).map((p) => [p.id, p.name]));
  const threshold = prefs?.eligibility_threshold ?? 80;
  const qs = (o: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ view, pillar: sp.pillar, days: String(days), ...o })) if (v) p.set(k, v);
    return `/research?${p}`;
  };

  return (
    <>
      <PageHeader
        title="Research Feed"
        description="Everything discovered from your sources, scored against your content profile. Only topics with a verified dossier and a score above the threshold become eligible for drafting."
      />
      <Card className="mb-6 px-5 py-4">
        <PipelineControls />
      </Card>

      <Tabs active={view} tabs={Object.entries(VIEWS).map(([k, v]) => ({ key: k, label: v.label, href: qs({ view: k }), count: countMap[k] }))} />

      <div className="mb-4 flex flex-wrap items-center gap-2 text-xs">
        <span className="text-ink-faint">Pillar:</span>
        <Link href={qs({ pillar: undefined })} className={!sp.pillar ? "font-medium text-ink" : "text-ink-soft hover:text-ink"}>
          All
        </Link>
        {(pillars ?? []).map((p) => (
          <Link key={p.id} href={qs({ pillar: p.id })} className={sp.pillar === p.id ? "font-medium text-ink" : "text-ink-soft hover:text-ink"}>
            {p.name}
          </Link>
        ))}
        <span className="ml-auto text-ink-faint">Window:</span>
        {[3, 7, 14, 30].map((d) => (
          <Link key={d} href={qs({ days: String(d) })} className={days === d ? "font-medium text-ink" : "text-ink-soft hover:text-ink"}>
            {d}d
          </Link>
        ))}
      </div>

      {error && <p className="text-sm text-bad">Failed to load topics: {error.message}</p>}

      {!topics?.length ? (
        <EmptyState
          title={view === "top" ? "Nothing has cleared the bar yet" : "No topics here"}
          description={view === "top" ? "That's normal. Run collection and ranking, or check “All scored” to see everything that was considered." : "Try a different view or a wider time window."}
        />
      ) : (
        <div className="space-y-3">
          {(topics as Topic[]).map((t, i) => (
            <Card key={t.id} className="px-5 py-4">
              <div className="flex items-start gap-4">
                <div className="flex w-12 shrink-0 flex-col items-center gap-1 pt-0.5">
                  <span className="font-mono text-[10px] text-ink-faint">#{i + 1}</span>
                  <ScoreBadge score={t.total_score} threshold={threshold} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/research/${t.id}`} className="text-[15px] font-medium leading-snug text-ink hover:text-accent">
                      {t.title}
                    </Link>
                    <TopicStatusBadge status={t.status} />
                    {t.eligible && <Badge tone="good">eligible</Badge>}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-faint">
                    <span>{t.source_name}</span>
                    <CredibilityBadge credibility={t.source_credibility} />
                    <span>· published {formatDate(t.published_at, prefs?.timezone)}</span>
                    {t.pillar_id && <span>· {pillarName.get(t.pillar_id)}</span>}
                    <ExternalLink href={t.url} className="text-xs">
                      Original
                    </ExternalLink>
                  </div>
                  <p className="mt-2 line-clamp-2 text-sm text-ink-soft">{t.scoring_rationale && t.llm_assessed ? t.scoring_rationale : t.summary}</p>
                  {t.duplicate_reason && <p className="mt-1 text-xs text-ink-faint">{t.duplicate_reason}</p>}
                  {t.gate_failures.length > 0 && t.status !== "duplicate" && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {t.gate_failures.map((g) => (
                        <Badge key={g} tone="warn" title={GATE_LABELS[g]}>
                          {GATE_LABELS[g] ?? g}
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>
                <div className="hidden shrink-0 md:block">
                  <TopicQuickActions topicId={t.id} status={t.status} initialNote={t.user_notes} />
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
