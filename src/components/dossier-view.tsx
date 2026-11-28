import type { DossierPoint, ResearchDossier } from "@/lib/types";
import { formatDate } from "@/lib/dates";
import { Badge, ExternalLink, ScoreBar } from "@/components/ui";

const KIND_TONE = { primary: "good", independent: "accent", discussion: "neutral", reference: "neutral" } as const;

function Points({ title, points }: { title: string; points: DossierPoint[] }) {
  if (!points.length) return null;
  return (
    <section>
      <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-faint">{title}</h4>
      <ul className="space-y-1.5">
        {points.map((p, i) => (
          <li key={i} className="text-sm text-ink-soft">
            {p.point}{" "}
            {p.inferred ? (
              <Badge title="Analytical inference — not stated by a source">analysis</Badge>
            ) : (
              <Badge tone={p.quote_verified ? "good" : "warn"}>{p.source_id}{p.quote_verified ? " ✓" : " ?"}</Badge>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Research dossier: everything the draft is allowed to rely on, with verification status. */
export function DossierView({ dossier, compact = false }: { dossier: ResearchDossier; compact?: boolean }) {
  const verified = dossier.key_findings.filter((f) => f.quote_verified).length;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2 text-xs text-ink-soft">
        <Badge tone={dossier.status === "ready" ? "good" : dossier.status === "failed" ? "bad" : "warn"}>
          {dossier.status === "ready" ? "Evidence sufficient" : dossier.status === "failed" ? "Research failed" : "Insufficient evidence"}
        </Badge>
        <span>
          {verified}/{dossier.key_findings.length} findings verified against source text
        </span>
        <span>· built {formatDate(dossier.created_at, undefined, true)}</span>
        {dossier.model && <span className="text-ink-faint">· {dossier.model}</span>}
      </div>

      {dossier.research_quality !== null && <ScoreBar label="Research quality (evidence-based)" value={dossier.research_quality} />}

      <section>
        <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-faint">Sources</h4>
        <ul className="space-y-1.5">
          {dossier.sources.map((s) => (
            <li key={s.id} className="flex items-start gap-2 text-sm">
              <span className="mt-0.5 font-mono text-[11px] text-ink-faint">{s.id}</span>
              <div className="min-w-0">
                <ExternalLink href={s.url} className="line-clamp-1 break-all">
                  {s.title || s.url}
                </ExternalLink>
                <div className="mt-0.5 flex flex-wrap gap-1.5 text-[11px] text-ink-faint">
                  <Badge tone={KIND_TONE[s.kind]}>{s.kind}</Badge>
                  <span>{s.origin}</span>
                  {s.published_at && <span>· {formatDate(s.published_at)}</span>}
                  {!s.fetched && <Badge tone="bad">not retrieved</Badge>}
                </div>
              </div>
            </li>
          ))}
        </ul>
      </section>

      {dossier.whats_new && (
        <section>
          <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-faint">What is genuinely new</h4>
          <p className="text-sm leading-relaxed text-ink">{dossier.whats_new}</p>
        </section>
      )}

      <section>
        <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-faint">Key evidence</h4>
        {dossier.key_findings.length ? (
          <ul className="space-y-3">
            {dossier.key_findings.map((f, i) => (
              <li key={i} className="text-sm">
                <div className="flex items-start gap-2">
                  <Badge tone={f.quote_verified ? "good" : "bad"} title={f.quote_verified ? "Quote found in retrieved source text" : "Quote NOT found in source text — do not rely on this"}>
                    {f.quote_verified ? "verified" : "unverified"}
                  </Badge>
                  <p className="text-ink">{f.finding}</p>
                </div>
                {!compact && (
                  <blockquote className="ml-[70px] mt-1 border-l-2 border-line pl-3 text-xs italic text-ink-soft">
                    “{f.quote}” <span className="not-italic text-ink-faint">— {f.source_id}</span>
                  </blockquote>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-ink-faint">No findings could be extracted.</p>
        )}
      </section>

      <Points title="Limitations" points={dossier.limitations} />
      <Points title="Counterarguments & other perspectives" points={dossier.counterarguments} />
      <Points title="Implications" points={dossier.implications} />

      {dossier.claims_requiring_attention.length > 0 && (
        <section className="rounded-lg border border-[#f0e0b8] bg-warn-soft/60 p-3">
          <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-warn">Claims requiring attention</h4>
          <ul className="space-y-1 text-sm text-ink-soft">
            {dossier.claims_requiring_attention.map((c, i) => (
              <li key={i}>
                <span className="text-ink">{c.claim}</span> — {c.reason}
              </li>
            ))}
          </ul>
        </section>
      )}

      {dossier.selection_reasoning && (
        <section>
          <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-faint">Why this topic</h4>
          <p className="whitespace-pre-line text-sm leading-relaxed text-ink-soft">{dossier.selection_reasoning}</p>
        </section>
      )}
    </div>
  );
}
