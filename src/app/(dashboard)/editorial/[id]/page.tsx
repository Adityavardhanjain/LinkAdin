import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { addDaysIso, formatDate, relativeTime, utcToLocalInput } from "@/lib/dates";
import { POST_FORMATS, type Draft, type EditorialEvaluation, type ResearchDossier } from "@/lib/types";
import { DraftStatusBadge } from "@/components/badges";
import { DossierView } from "@/components/dossier-view";
import { DraftImageControl, HashtagList, MentionList, PublishActions, ReviewActions } from "@/components/draft-actions";
import { DraftEditor } from "@/components/draft-editor";
import { Badge, Card, CardBody, CardHeader, ExternalLink, Notice, ScoreBadge, ScoreBar } from "@/components/ui";
import { composeFinalPost } from "@/server/services/publishing/compose";
import { getConnectionStatus } from "@/server/services/publishing/tokens";
import { isLinkedInConfigured } from "@/lib/env";
import { QA_GATE_LABELS } from "@/server/services/verification/evaluate";

export const maxDuration = 300;

const VERDICT_TONE = { supported: "good", partially_supported: "warn", unsupported: "bad", contradicted: "bad", opinion: "neutral" } as const;
const BREAKDOWN_LABELS: Record<string, string> = {
  factual_support: "Factual support",
  interpretation: "Interpretation supported by evidence",
  value_add: "Adds beyond a summary",
  style_match: "Sounds like you",
  originality: "Originality",
  clarity: "Clarity of reasoning",
};

export default async function DraftWorkspace({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { db, user } = await requireUser();
  const { data: draftRow } = await db.from("drafts").select("*").eq("id", id).maybeSingle();
  if (!draftRow) notFound();
  const draft = draftRow as Draft;

  const [{ data: evals }, { data: tags }, { data: mentions }, { data: dossier }, { data: revisions }, { data: schedule }, { data: prefs }, { data: style }, connection] = await Promise.all([
    db.from("editorial_evaluations").select("*").eq("draft_id", id).order("created_at", { ascending: false }).limit(5),
    // Keep UI tag order deterministic when batch rows share created_at.
    db.from("hashtag_suggestions").select("id, tag, reason, accepted").eq("draft_id", id).order("created_at").order("tag", { ascending: true }),
    db.from("mention_suggestions").select("id, accepted, reason, evidence, account:account_registry(name, entity_type, linkedin_url, entity_urn, urn_verified)").eq("draft_id", id),
    draft.dossier_id ? db.from("research_dossiers").select("*").eq("id", draft.dossier_id).maybeSingle() : Promise.resolve({ data: null }),
    db.from("draft_revisions").select("id, version, origin, created_at, diff_summary").eq("draft_id", id).order("created_at", { ascending: false }).limit(20),
    db.from("publishing_schedule").select("*").eq("draft_id", id).in("status", ["scheduled", "needs_attention", "failed", "publishing"]).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    db.from("user_preferences").select("timezone, eligibility_threshold, default_publish_hour").single(),
    db.from("style_profiles").select("max_length").single(),
    getConnectionStatus(user.id),
  ]);

  const tz = prefs?.timezone ?? "UTC";
  const threshold = prefs?.eligibility_threshold ?? 80;
  const evaluation = (evals?.[0] ?? null) as EditorialEvaluation | null;
  const evalStale = evaluation && evaluation.draft_version !== draft.version;
  const acceptedTags = (tags ?? []).filter((t) => t.accepted).map((t) => t.tag as string);
  const mentionRows = (mentions ?? []).map((m) => {
    const a = (Array.isArray(m.account) ? m.account[0] : m.account) as { name: string; entity_type: string; linkedin_url: string; entity_urn: string | null; urn_verified: boolean };
    return { id: m.id as string, accepted: m.accepted as boolean, reason: m.reason as string, evidence: m.evidence as string | null, name: a?.name ?? "?", entityType: a?.entity_type ?? "", linkedinUrl: a?.linkedin_url ?? "#", linkable: !!(a?.urn_verified && a?.entity_urn) };
  });
  const editable = ["pending_review", "qa_failed", "approved", "failed", "rejected"].includes(draft.status);
  const finalText = composeFinalPost(draft.content, acceptedTags);

  const defaultWhen = `${utcToLocalInput(addDaysIso(1), tz).slice(0, 10)}T${String(prefs?.default_publish_hour ?? 9).padStart(2, "0")}:00`;
  const linkedinReady = isLinkedInConfigured() && connection.connected && connection.canPost;

  return (
    <>
      <Link href="/editorial" className="mb-3 inline-block text-xs text-ink-faint hover:text-ink">
        ← Editorial
      </Link>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-serif text-[26px] leading-tight tracking-tight text-ink">{draft.title}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-ink-soft">
            <DraftStatusBadge status={draft.status} />
            <ScoreBadge score={draft.quality_score} threshold={threshold} label="QA" />
            <Badge>{POST_FORMATS.find((f) => f.value === draft.format)?.label ?? draft.format}</Badge>
            {draft.generation_meta?.missing_voice_data === true && <Badge tone="warn">Missing voice data</Badge>}
            <span>v{draft.version}</span>
            <span>· created {relativeTime(draft.created_at)}</span>
            {draft.topic_id && (
              <Link href={`/research/${draft.topic_id}`} className="text-accent">
                View topic →
              </Link>
            )}
          </div>
        </div>
      </div>

      {draft.status === "qa_failed" && evaluation && (
        <div className="mb-6">
          <Notice tone="warn" title="Held back by editorial QA">
            {evaluation.gate_failures.map((g) => QA_GATE_LABELS[g] ?? g).join(" · ")}
          </Notice>
        </div>
      )}
      {draft.generation_meta?.missing_voice_data === true && (
        <div className="mb-6">
          <Notice tone="warn" title="Generated without complete voice data">
            This draft was written with {draft.generation_meta?.had_personal_context ? "personal context set" : "empty personal context"} and{" "}
            {String(draft.generation_meta?.reference_sample_count ?? 0)}/5 recommended writing samples.{" "}
            <Link href="/profile" className="font-medium underline">
              Update Writing Profile →
            </Link>
          </Notice>
        </div>
      )}
      {Boolean(draft.generation_meta?.manual_request) && draft.generation_meta?.topic_eligible === false && (
        <div className="mb-6">
          <Notice tone="neutral">You requested this draft manually for a topic below the automatic publishing threshold. QA gates still apply.</Notice>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card className="overflow-hidden">
            <DraftEditor draftId={draft.id} content={draft.content} hashtags={acceptedTags} mentionNames={mentionRows.filter((m) => m.accepted && m.linkable).map((m) => m.name)} imageUrl={draft.image_url} imageAlt={draft.image_alt} editable={editable && !["scheduled", "publishing", "published"].includes(draft.status)} maxLength={style?.max_length ?? 1350} />
          </Card>

          <Card>
            <CardHeader
              title="Editorial evaluation"
              subtitle={evaluation ? `${evaluation.passed ? "Passed" : "Did not pass"} · ${formatDate(evaluation.created_at, tz, true)}${evaluation.model ? ` · ${evaluation.model}` : ""}` : "Not evaluated yet"}
              action={evaluation ? <ScoreBadge score={evaluation.overall_score} threshold={threshold} /> : null}
            />
            {evaluation ? (
              <CardBody className="space-y-5">
                {evalStale && <Notice tone="warn">This evaluation is for v{evaluation.draft_version}; the draft is now v{draft.version}. Re-run QA to check your edits.</Notice>}
                <div className="grid gap-3 sm:grid-cols-2">
                  {Object.entries(evaluation.breakdown).map(([k, v]) => (
                    <ScoreBar key={k} label={BREAKDOWN_LABELS[k] ?? k} value={v as number} />
                  ))}
                </div>
                {evaluation.gate_failures.length > 0 && (
                  <div>
                    <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-bad">Gates failed</p>
                    {evaluation.gate_failures.map((g) => (
                      <p key={g} className="text-sm text-bad">• {QA_GATE_LABELS[g] ?? g}</p>
                    ))}
                  </div>
                )}
                <div>
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-faint">Claim-by-claim check</p>
                  {evaluation.claim_checks.length ? (
                    <ul className="space-y-2">
                      {evaluation.claim_checks.map((c, i) => (
                        <li key={i} className="flex items-start gap-2 text-sm">
                          <Badge tone={VERDICT_TONE[c.verdict]}>{c.verdict.replace("_", " ")}</Badge>
                          <div>
                            <p className="text-ink">{c.claim}</p>
                            {(c.note || c.source_id) && <p className="text-xs text-ink-faint">{c.source_id ? `${c.source_id} · ` : ""}{c.note}</p>}
                          </div>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-ink-faint">No factual claims extracted.</p>
                  )}
                </div>
                {evaluation.issues.length > 0 && (
                  <div>
                    <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-faint">Issues & suggestions</p>
                    <ul className="space-y-1 text-sm text-ink-soft">
                      {evaluation.issues.map((s, i) => (
                        <li key={i}>• {s}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </CardBody>
            ) : (
              <CardBody>
                <p className="text-sm text-ink-faint">Run QA to evaluate this draft.</p>
              </CardBody>
            )}
          </Card>

          {dossier && (
            <Card>
              <CardHeader title="Research dossier" subtitle="The only material this draft may rely on" />
              <CardBody>
                <DossierView dossier={dossier as ResearchDossier} />
              </CardBody>
            </Card>
          )}
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader title={["approved", "scheduled", "publishing", "failed"].includes(draft.status) || schedule ? "Publish" : "Review"} />
            <CardBody>
              {draft.status === "published" ? (
                <p className="text-sm text-good">Published. See Analytics for performance.</p>
              ) : (
                <>
                  <ReviewActions draftId={draft.id} status={draft.status} qaPassed={!!evaluation?.passed && !evalStale} format={draft.format} />
                  <PublishActions
                    draftId={draft.id}
                    status={draft.status}
                    finalText={finalText}
                    defaultWhen={defaultWhen}
                    linkedinReady={linkedinReady}
                    schedule={schedule ? { id: schedule.id, status: schedule.status, scheduledForLocal: utcToLocalInput(schedule.scheduled_for, tz), method: schedule.method, last_error: schedule.last_error } : null}
                  />
                </>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Post image" subtitle="Uploaded via LinkedIn Images API on publish" />
            <CardBody>
              <DraftImageControl draftId={draft.id} imageUrl={draft.image_url} imageAlt={draft.image_alt} editable={editable && !["scheduled", "publishing", "published"].includes(draft.status)} />
            </CardBody>
          </Card>

          {(() => {
            const car = (draft.generation_meta as Record<string, unknown> | null)?.carousel as
              | { pdf_url?: string; title?: string; slides?: { headline?: string }[]; for_date?: string }
              | undefined;
            if (!car?.pdf_url) return null;
            return (
              <Card>
                <CardHeader title="Wednesday Carousel PDF" subtitle={car.for_date ? `Scheduled ${car.for_date}` : "Document carousel"} />
                <CardBody className="space-y-2.5 text-xs">
                  <ExternalLink href={car.pdf_url} className="font-medium text-accent">
                    Open Carousel PDF
                  </ExternalLink>
                  {car.slides?.length ? (
                    <ol className="space-y-1 text-ink-soft">
                      {car.slides.map((s, idx) => (
                        <li key={idx} className="truncate">
                          {idx + 1}. {s.headline || "Slide"}
                        </li>
                      ))}
                    </ol>
                  ) : null}
                </CardBody>
              </Card>
            );
          })()}

          <Card>
            <CardHeader title="Hashtags" subtitle="Click to include/exclude — each has a reason" />
            <CardBody>
              <HashtagList draftId={draft.id} editable={editable && !["scheduled", "publishing", "published"].includes(draft.status)} tags={(tags ?? []) as { id: string; tag: string; reason: string; accepted: boolean }[]} />
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Account mentions" subtitle="Only registry accounts that appear in the source material" />
            <CardBody>
              <MentionList draftId={draft.id} editable={editable && !["scheduled", "publishing", "published"].includes(draft.status)} mentions={mentionRows} />
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Revision history" />
            <ul className="divide-y divide-line">
              {(revisions ?? []).map((r) => (
                <li key={r.id} className="flex items-center justify-between px-5 py-2 text-xs">
                  <span className="text-ink">
                    v{r.version} · {String(r.origin).replace("_", " ")}
                  </span>
                  <span className="text-ink-faint">{relativeTime(r.created_at)}</span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}
