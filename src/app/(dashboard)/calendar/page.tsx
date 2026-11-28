import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { formatDate, utcToLocalInput, ymdInTz } from "@/lib/dates";
import { DraftStatusBadge } from "@/components/badges";
import { RescheduleForm } from "@/components/reschedule-form";
import { Badge, Card, CardBody, CardHeader, cn, EmptyState, PageHeader } from "@/components/ui";
import type { DraftStatus } from "@/lib/types";

export const metadata = { title: "Content Calendar" };

interface CalItem {
  id: string;
  draftId: string;
  title: string;
  kind: "scheduled" | "published" | "draft" | "attention";
  at: string;
  method?: string;
  status?: string;
}

export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const sp = await searchParams;
  const { db } = await requireUser();
  const { data: prefs } = await db.from("user_preferences").select("timezone").single();
  const tz = prefs?.timezone ?? "UTC";

  const nowYmd = ymdInTz(new Date(), tz);
  const [y, m] = (sp.month && /^\d{4}-\d{2}$/.test(sp.month) ? sp.month : nowYmd.slice(0, 7)).split("-").map(Number);
  const monthStart = new Date(Date.UTC(y, m - 1, 1));
  const monthEnd = new Date(Date.UTC(y, m, 1));
  const rangeStart = new Date(monthStart.getTime() - 7 * 86_400_000).toISOString(); // fixed offsets from the month, not "now"
  const rangeEnd = new Date(monthEnd.getTime() + 7 * 86_400_000).toISOString();

  const [{ data: schedules }, { data: published }, { data: drafts }, { data: attention }, { data: history }] = await Promise.all([
    db.from("publishing_schedule").select("id, draft_id, scheduled_for, status, method, last_error, draft:drafts(title, status)").in("status", ["scheduled", "needs_attention", "failed", "publishing"]).gte("scheduled_for", rangeStart).lt("scheduled_for", rangeEnd),
    db.from("published_posts").select("id, draft_id, content, published_at, method, post_url").gte("published_at", rangeStart).lt("published_at", rangeEnd),
    db.from("drafts").select("id, title, status, created_at").in("status", ["pending_review", "approved", "qa_failed"]).gte("created_at", rangeStart).lt("created_at", rangeEnd),
    db.from("publishing_schedule").select("id, draft_id, scheduled_for, last_error, status, draft:drafts(title)").in("status", ["needs_attention", "failed"]).order("scheduled_for"),
    db.from("published_posts").select("id, content, published_at, method, post_url").order("published_at", { ascending: false }).limit(15),
  ]);

  const titleOf = (d: unknown) => ((Array.isArray(d) ? d[0] : d) as { title?: string } | null)?.title ?? "Untitled";
  const items: CalItem[] = [
    ...(schedules ?? []).map((s) => ({ id: s.id, draftId: s.draft_id, title: titleOf(s.draft), kind: (s.status === "scheduled" || s.status === "publishing" ? "scheduled" : "attention") as CalItem["kind"], at: s.scheduled_for, method: s.method, status: s.status })),
    ...(published ?? []).map((p) => ({ id: p.id, draftId: p.draft_id ?? "", title: (p.content as string).split("\n")[0].slice(0, 80), kind: "published" as const, at: p.published_at, method: p.method })),
    ...(drafts ?? []).map((d) => ({ id: d.id, draftId: d.id, title: d.title, kind: "draft" as const, at: d.created_at, status: d.status })),
  ];
  const byDay = new Map<string, CalItem[]>();
  for (const it of items) {
    const k = ymdInTz(new Date(it.at), tz);
    byDay.set(k, [...(byDay.get(k) ?? []), it]);
  }

  // Monday-first grid
  const firstDow = (monthStart.getUTCDay() + 6) % 7;
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells: (string | null)[] = [...Array(firstDow).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => `${y}-${String(m).padStart(2, "0")}-${String(i + 1).padStart(2, "0")}`)];
  while (cells.length % 7) cells.push(null);
  const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  const monthLabel = monthStart.toLocaleString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  const upcoming = (schedules ?? []).filter((s) => s.status === "scheduled").sort((a, b) => a.scheduled_for.localeCompare(b.scheduled_for));

  const tone = { scheduled: "bg-accent-soft text-accent border-[#d3deee]", published: "bg-good-soft text-good border-[#cfe5d8]", draft: "bg-stone-100 text-ink-soft border-line", attention: "bg-warn-soft text-warn border-[#f0e0b8]" };

  return (
    <>
      <PageHeader title="Content Calendar" description={`All times in ${tz}. Scheduled posts publish only if approved; you can move any scheduled date.`} />

      {(attention ?? []).length > 0 && (
        <Card className="mb-6 border-[#f0e0b8]">
          <CardHeader title="Needs attention" subtitle="Publishing outcome uncertain or failed — check LinkedIn before retrying" />
          <ul className="divide-y divide-line">
            {(attention ?? []).map((a) => (
              <li key={a.id} className="px-5 py-3 text-sm">
                <Link href={`/editorial/${a.draft_id}`} className="font-medium text-ink hover:text-accent">
                  {titleOf(a.draft)}
                </Link>
                <p className="mt-0.5 text-xs text-warn">{a.last_error}</p>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <div className="flex items-center justify-between border-b border-line px-5 py-3">
            <Link href={`/calendar?month=${prev}`} className="text-sm text-ink-soft hover:text-ink">←</Link>
            <p className="font-serif text-lg text-ink">{monthLabel}</p>
            <Link href={`/calendar?month=${next}`} className="text-sm text-ink-soft hover:text-ink">→</Link>
          </div>
          <div className="grid grid-cols-7 border-b border-line text-center text-[11px] font-medium uppercase tracking-wide text-ink-faint">
            {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
              <div key={d} className="py-2">{d}</div>
            ))}
          </div>
          <div className="grid grid-cols-7">
            {cells.map((day, i) => (
              <div key={i} className={cn("min-h-[96px] border-b border-r border-line p-1.5", (i + 1) % 7 === 0 && "border-r-0", !day && "bg-stone-50/60")}>
                {day && (
                  <>
                    <p className={cn("mb-1 text-right text-[11px] tabular-nums", day === nowYmd ? "font-semibold text-accent" : "text-ink-faint")}>{Number(day.slice(8))}</p>
                    <div className="space-y-1">
                      {(byDay.get(day) ?? []).slice(0, 4).map((it) => (
                        <Link key={`${it.kind}-${it.id}`} href={it.draftId ? `/editorial/${it.draftId}` : "/analytics"} className={cn("block truncate rounded border px-1 py-0.5 text-[10.5px] leading-tight", tone[it.kind])} title={`${it.kind}: ${it.title}`}>
                          {it.title}
                        </Link>
                      ))}
                      {(byDay.get(day) ?? []).length > 4 && <p className="text-[10px] text-ink-faint">+{(byDay.get(day) ?? []).length - 4} more</p>}
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-3 px-5 py-3 text-[11px] text-ink-soft">
            <span><Badge tone="accent">scheduled</Badge></span>
            <span><Badge tone="good">published</Badge></span>
            <span><Badge>draft (created)</Badge></span>
            <span><Badge tone="warn">needs attention</Badge></span>
          </div>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Upcoming" subtitle="Change the publishing date of any scheduled post" />
            {upcoming.length ? (
              <ul className="divide-y divide-line">
                {upcoming.map((s) => (
                  <li key={s.id} className="space-y-2 px-5 py-3">
                    <div className="flex items-center justify-between gap-2">
                      <Link href={`/editorial/${s.draft_id}`} className="line-clamp-1 text-sm font-medium text-ink hover:text-accent">
                        {titleOf(s.draft)}
                      </Link>
                      <Badge tone={s.method === "api" ? "good" : "neutral"}>{s.method === "api" ? "auto" : "manual"}</Badge>
                    </div>
                    <RescheduleForm draftId={s.draft_id} when={utcToLocalInput(s.scheduled_for, tz)} />
                  </li>
                ))}
              </ul>
            ) : (
              <CardBody>
                <EmptyState title="Nothing scheduled" description="Approve a draft in Editorial, then schedule it." />
              </CardBody>
            )}
          </Card>

          <Card>
            <CardHeader title="History" subtitle="Most recent publications" />
            <ul className="divide-y divide-line">
              {(history ?? []).map((p) => (
                <li key={p.id} className="px-5 py-2.5">
                  <p className="line-clamp-1 text-sm text-ink">{(p.content as string).split("\n")[0]}</p>
                  <p className="text-xs text-ink-faint">
                    {formatDate(p.published_at, tz)} · {p.method === "api" ? "via API" : "manual"}
                  </p>
                </li>
              ))}
              {!history?.length && <li className="px-5 py-3 text-sm text-ink-faint">No publications yet.</li>}
            </ul>
          </Card>
          {(drafts ?? []).length > 0 && (
            <Card>
              <CardHeader title="Drafts this month" />
              <ul className="divide-y divide-line">
                {(drafts ?? []).slice(0, 8).map((d) => (
                  <li key={d.id} className="flex items-center justify-between gap-2 px-5 py-2">
                    <Link href={`/editorial/${d.id}`} className="line-clamp-1 text-sm text-ink hover:text-accent">{d.title}</Link>
                    <DraftStatusBadge status={d.status as DraftStatus} />
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
