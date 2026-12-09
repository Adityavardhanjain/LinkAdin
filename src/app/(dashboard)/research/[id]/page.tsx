import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { formatDate } from "@/lib/dates";
import type { Draft, ResearchDossier, ScoreBreakdown, Topic } from "@/lib/types";
import { CredibilityBadge, DraftStatusBadge, TopicStatusBadge } from "@/components/badges";
import { DossierView } from "@/components/dossier-view";
import { TopicDetailActions, TopicQuickActions } from "@/components/topic-actions";
import { Badge, Card, CardBody, CardHeader, EmptyState, ExternalLink, PageHeader, ScoreBadge, ScoreBar } from "@/components/ui";
import { DIMENSIONS, GATE_LABELS } from "@/server/services/scoring";

export const maxDuration = 300;

export default async function TopicPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { db } = await requireUser();
  const [{ data: topic }, { data: dossier }, { data: drafts }, { data: prefs }] = await Promise.all([
    db.from("topics").select("*").eq("id", id).maybeSingle(),
    db.from("research_dossiers").select("*").eq("topic_id", id).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    db.from("drafts").select("id, title, status, quality_score, created_at").eq("topic_id", id).order("created_at", { ascending: false }),
    db.from("user_preferences").select("eligibility_threshold, min_research_quality, timezone").single(),
  ]);
  if (!topic) notFound();
  const t = topic as Topic;
  const breakdown = (t.score_breakdown ?? {}) as ScoreBreakdown;
  const threshold = prefs?.eligibility_threshold ?? 80;
  const rqExplanation = (breakdown.signals?.research_quality_explanation as string[] | undefined) ?? [];

  return (
    <>
      <Link href="/research" className="mb-3 inline-block text-xs text-ink-faint hover:text-ink">
        ← Research feed
      </Link>
      <PageHeader
        title={t.title}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <span>{t.source_name}</span>
            <CredibilityBadge credibility={t.source_credibility} />
            <span>· published {formatDate(t.published_at, prefs?.timezone)}</span>
            <span>· discovered {formatDate(t.discovered_at, prefs?.timezone)}</span>
            <TopicStatusBadge status={t.status} />
          </span>
        }
        actions={<TopicQuickActions topicId={t.id} status={t.status} initialNote={t.user_notes} />}
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader title="Source" subtitle="As provided by the source — never generated" />
            <CardBody className="space-y-2 text-sm">
              <ExternalLink href={t.url} className="break-all">
                {t.url}
              </ExternalLink>
              {t.authors.length > 0 && <p className="text-xs text-ink-faint">By {t.authors.slice(0, 8).join(", ")}{t.authors.length > 8 ? " et al." : ""}</p>}
              <p className="leading-relaxed text-ink-soft">{t.summary || "No excerpt provided by the source."}</p>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Research dossier" subtitle="Retrieved sources, quoted evidence verified against source text, limitations and counterarguments" />
            <CardBody>
              {dossier ? (
                <DossierView dossier={dossier as ResearchDossier} />
              ) : (
                <EmptyState title="No dossier yet" description="Build one to retrieve the primary source, find corroborating sources and verify the evidence." />
              )}
            </CardBody>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader
              title="Topic score"
              subtitle={breakdown.phase === "post_dossier" ? "Includes evidence-based research quality" : breakdown.phase === "assessed" ? "Assessed; dossier pending" : "Heuristic pre-score"}
              action={<ScoreBadge score={t.total_score} threshold={threshold} />}
            />
            <CardBody className="space-y-3">
              {DIMENSIONS.map((d) => (
                <ScoreBar
                  key={d.key}
                  label={`${d.label} · ${Math.round((breakdown.weights?.[d.key] ?? 0) * 100)}%`}
                  value={breakdown.dimensions?.[d.key]}
                  hint={d.description}
                  threshold={d.key === "research_quality" ? prefs?.min_research_quality : undefined}
                />
              ))}
              {t.gate_failures.length > 0 ? (
                <div className="space-y-1 border-t border-line pt-3">
                  <p className="text-xs font-medium text-ink-soft">Mandatory gates not met</p>
                  {t.gate_failures.map((g) => (
                    <p key={g} className="text-xs text-warn">• {GATE_LABELS[g] ?? g}</p>
                  ))}
                </div>
              ) : t.eligible ? (
                <p className="border-t border-line pt-3 text-xs text-good">All gates passed — eligible for drafting.</p>
              ) : null}
              {t.scoring_rationale && <p className="border-t border-line pt-3 text-xs leading-relaxed text-ink-soft">{t.scoring_rationale}</p>}
              {rqExplanation.length > 0 && (
                <details className="text-xs text-ink-soft">
                  <summary className="cursor-pointer text-ink-faint">How research quality was computed</summary>
                  <ul className="mt-1 space-y-0.5">
                    {rqExplanation.map((e, i) => (
                      <li key={i}>• {e}</li>
                    ))}
                  </ul>
                </details>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Write about this" />
            <CardBody>
              <TopicDetailActions topicId={t.id} hasDossier={!!dossier} notes={t.user_notes} />
            </CardBody>
          </Card>

          {drafts && drafts.length > 0 && (
            <Card>
              <CardHeader title="Drafts from this topic" />
              <ul className="divide-y divide-line">
                {(drafts as Draft[]).map((d) => (
                  <li key={d.id} className="flex items-center gap-2 px-5 py-2.5">
                    <Link href={`/editorial/${d.id}`} className="line-clamp-1 flex-1 text-sm text-ink hover:text-accent">
                      {d.title}
                    </Link>
                    <DraftStatusBadge status={d.status} />
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {t.matched_keywords.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {t.matched_keywords.map((k) => (
                <Badge key={k}>{k}</Badge>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
