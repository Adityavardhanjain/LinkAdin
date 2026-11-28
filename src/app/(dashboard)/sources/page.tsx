import { requireUser } from "@/lib/auth";
import { relativeTime } from "@/lib/dates";
import type { ResearchSource } from "@/lib/types";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { AddSourceForm } from "@/components/add-source-form";
import { CredibilityBadge } from "@/components/badges";
import { Badge, Card, CardBody, CardHeader, PageHeader } from "@/components/ui";
import { sourceOpAction } from "@/app/actions/sources";
import { listConnectors } from "@/server/services/research/connectors";

export const metadata = { title: "Sources" };
export const maxDuration = 120;

function describeConfig(s: ResearchSource): string {
  const c = s.config as Record<string, unknown>;
  return String(c.url ?? c.repo ?? c.query ?? (c.minPoints ? `≥ ${c.minPoints} points` : "")) || "—";
}

export default async function SourcesPage() {
  const { db } = await requireUser();
  const [{ data: sources }, { data: pillars }] = await Promise.all([
    db.from("research_sources").select("*").order("enabled", { ascending: false }).order("name"),
    db.from("content_pillars").select("id, name").order("sort_order"),
  ]);
  const pillarName = new Map((pillars ?? []).map((p) => [p.id as string, p.name as string]));
  const connectors = listConnectors();

  return (
    <>
      <PageHeader
        title="Sources"
        description="Modular source connectors. Add any RSS/Atom feed, arXiv query, GitHub repository or Hacker News filter without changing code. New connector types are a single file in src/server/services/research/connectors."
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-2">
          {(sources as ResearchSource[] | null)?.map((s) => (
            <Card key={s.id} className={s.enabled ? "px-5 py-4" : "px-5 py-4 opacity-60"}>
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-medium text-ink">{s.name}</p>
                <Badge>{connectors.find((c) => c.id === s.connector)?.label ?? s.connector}</Badge>
                <CredibilityBadge credibility={s.credibility} />
                {s.pillar_id && <Badge tone="accent">{pillarName.get(s.pillar_id)}</Badge>}
                <span className="ml-auto text-xs text-ink-faint">
                  {s.last_fetched_at ? `fetched ${relativeTime(s.last_fetched_at)}` : "never fetched"}
                </span>
              </div>
              <p className="mt-1 truncate font-mono text-[11px] text-ink-faint">{describeConfig(s)}</p>
              {s.last_status === "error" && <p className="mt-1 text-xs text-bad">Last fetch failed: {s.last_error}</p>}
              <div className="mt-2 flex flex-wrap gap-1">
                <ActionForm action={sourceOpAction} hidden={{ sourceId: s.id, op: "toggle", value: String(!s.enabled) }} showMessage={false}>
                  <SubmitButton size="sm" variant="ghost">{s.enabled ? "Disable" : "Enable"}</SubmitButton>
                </ActionForm>
                <ActionForm action={sourceOpAction} hidden={{ sourceId: s.id, op: "fetch" }}>
                  <SubmitButton size="sm" variant="ghost" pendingText="Fetching…">Fetch now</SubmitButton>
                </ActionForm>
                {(["primary", "reputable", "community"] as const)
                  .filter((c) => c !== s.credibility)
                  .map((c) => (
                    <ActionForm key={c} action={sourceOpAction} hidden={{ sourceId: s.id, op: "credibility", value: c }} showMessage={false}>
                      <SubmitButton size="sm" variant="ghost">Mark {c}</SubmitButton>
                    </ActionForm>
                  ))}
                <ActionForm action={sourceOpAction} hidden={{ sourceId: s.id, op: "delete" }} showMessage={false}>
                  <SubmitButton size="sm" variant="ghost" confirm={`Remove "${s.name}"?`}>Remove</SubmitButton>
                </ActionForm>
              </div>
            </Card>
          ))}
        </div>
        <div className="space-y-6">
          <Card className="h-fit">
            <CardHeader title="Add a source" />
            <CardBody>
              <AddSourceForm connectors={connectors} pillars={(pillars ?? []) as { id: string; name: string }[]} />
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Credibility levels" />
            <CardBody className="space-y-2 text-xs text-ink-soft">
              <p><CredibilityBadge credibility="primary" /> The originator: research lab, space agency, paper, official repo. Highest research-quality baseline.</p>
              <p><CredibilityBadge credibility="reputable" /> Established publication or recognised expert. Good, but the dossier looks for the primary source.</p>
              <p><CredibilityBadge credibility="community" /> Aggregators and forums. Used for discovery only; never treated as evidence.</p>
            </CardBody>
          </Card>
        </div>
      </div>
    </>
  );
}
