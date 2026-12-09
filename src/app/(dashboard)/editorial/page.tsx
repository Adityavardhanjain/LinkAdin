import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { relativeTime } from "@/lib/dates";
import { POST_FORMATS, type Draft } from "@/lib/types";
import { DraftStatusBadge } from "@/components/badges";
import { Badge, Card, EmptyState, Notice, PageHeader, ScoreBadge, Tabs } from "@/components/ui";

export const metadata = { title: "Editorial" };

const VIEWS: Record<string, { label: string; statuses: string[] }> = {
  review: { label: "Awaiting review", statuses: ["pending_review"] },
  held: { label: "Held back by QA", statuses: ["qa_failed"] },
  approved: { label: "Approved & scheduled", statuses: ["approved", "scheduled", "publishing", "failed"] },
  published: { label: "Published", statuses: ["published"] },
  rejected: { label: "Rejected", statuses: ["rejected", "archived"] },
};

export default async function EditorialPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const sp = await searchParams;
  const { db } = await requireUser();
  const [{ data: prefs }, { data: style }, { count: sampleCount }, counts] = await Promise.all([
    db.from("user_preferences").select("eligibility_threshold, require_human_approval").single(),
    db.from("style_profiles").select("personal_context").single(),
    db.from("writing_samples").select("id", { count: "exact", head: true }).eq("use_as_reference", true),
    Promise.all(
      Object.entries(VIEWS).map(async ([k, v]) => {
        const { count } = await db.from("drafts").select("id", { count: "exact", head: true }).in("status", v.statuses);
        return [k, count ?? 0] as const;
      }),
    ),
  ]);
  const countMap = Object.fromEntries(counts);
  const currentVoiceIncomplete = !style?.personal_context?.trim() || (sampleCount ?? 0) < 5;
  const view =
    sp.view && VIEWS[sp.view]
      ? sp.view
      : countMap.review === 0 && countMap.approved > 0
        ? "approved"
        : "review";

  const { data: drafts } = await db
    .from("drafts")
    .select("id, title, content, image_url, status, quality_score, qa_passed, format, version, created_at, updated_at, rejection_reason, topic_id, generation_meta")
    .in("status", VIEWS[view].statuses)
    .order("updated_at", { ascending: false })
    .limit(100);

  const threshold = prefs?.eligibility_threshold ?? 80;
  const formatLabel = new Map(POST_FORMATS.map((f) => [f.value, f.label]));

  return (
    <>
      <PageHeader
        title="Editorial"
        description={
          prefs?.require_human_approval === false
            ? "Full autopilot is ON: drafts that pass every QA gate are automatically approved and scheduled for the next open weekday 09:00 slot."
            : "Every draft is evaluated before you see it. Nothing is published without your explicit approval."
        }
      />
      {currentVoiceIncomplete && (
        <div className="mb-4">
          <Notice tone="warn" title="Voice profile is incomplete">
            {!style?.personal_context?.trim() ? "Personal context is empty" : "Personal context is set"} · {sampleCount ?? 0}/5 recommended reference samples active.{" "}
            <Link href="/profile" className="font-medium underline">
              Complete Writing Profile →
            </Link>
          </Notice>
        </div>
      )}
      <Tabs active={view} tabs={Object.entries(VIEWS).map(([k, v]) => ({ key: k, label: v.label, href: `/editorial?view=${k}`, count: countMap[k] }))} />
      {view === "held" && (
        <p className="-mt-2 mb-4 text-xs text-ink-soft">
          These drafts failed editorial QA (unsupported claims, weak value-add, style problems…). They stay here so you can see why — fix, regenerate or reject them.
        </p>
      )}
      {!drafts?.length ? (
        <EmptyState
          title={view === "review" ? "Nothing awaiting review" : "Nothing here"}
          description={view === "review" ? "Drafts appear only when a topic clears the quality bar and the draft passes QA. Quiet days are expected." : undefined}
        />
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {(drafts as Draft[]).map((d) => {
            const meta = (d.generation_meta ?? {}) as Record<string, unknown>;
            const missingVoice =
              meta.missing_voice_data === true || (meta.missing_voice_data === undefined && currentVoiceIncomplete);
            return (
              <Link key={d.id} href={`/editorial/${d.id}`} className="group">
                <Card className="h-full px-5 py-4 transition-shadow group-hover:shadow-md">
                  <div className="flex flex-wrap items-center gap-2">
                    <ScoreBadge score={d.quality_score} threshold={threshold} label="QA" />
                    <DraftStatusBadge status={d.status} />
                    <Badge>{formatLabel.get(d.format) ?? d.format}</Badge>
                    {missingVoice && <Badge tone="warn">Missing voice data</Badge>}
                    <span className="ml-auto text-xs text-ink-faint">v{d.version} · {relativeTime(d.updated_at)}</span>
                  </div>
                  <p className="mt-2.5 font-medium text-ink group-hover:text-accent">{d.title}</p>
                  <p className="mt-1.5 line-clamp-3 text-sm text-ink-soft">{d.content}</p>
                  {d.rejection_reason && <p className="mt-2 text-xs text-bad">Rejected: {d.rejection_reason}</p>}
                </Card>
              </Link>
            );
          })}
        </div>
      )}
    </>
  );
}
