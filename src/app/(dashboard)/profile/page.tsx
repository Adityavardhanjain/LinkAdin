import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { relativeTime } from "@/lib/dates";
import { POST_FORMATS, type ContentPillar, type StyleProfile, type WritingSample } from "@/lib/types";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { BulkSampleImport } from "@/components/bulk-sample-import";
import { Badge, Card, CardBody, CardHeader, EmptyState, Field, Input, Notice, PageHeader, Select, Tabs, Textarea } from "@/components/ui";
import {
  addSampleAction,
  avoidSuggestionAction,
  deletePillarAction,
  learnedRuleAction,
  sampleOpAction,
  savePillarAction,
  updateStyleAction,
} from "@/app/actions/profile";
import { learnNowAction } from "@/app/actions/pipeline";

export const metadata = { title: "Writing Profile" };

const TABS = [
  { key: "style", label: "Tone & style" },
  { key: "samples", label: "Writing samples" },
  { key: "pillars", label: "Content pillars" },
  { key: "learning", label: "Learning & feedback" },
];

export default async function ProfilePage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const sp = await searchParams;
  const tab = TABS.some((t) => t.key === sp.tab) ? sp.tab! : "style";
  const { db } = await requireUser();
  const [{ data: style }, { data: samples }, { data: pillars }, { data: feedback }] = await Promise.all([
    db.from("style_profiles").select("*").single(),
    db.from("writing_samples").select("*").order("created_at", { ascending: false }).limit(200),
    db.from("content_pillars").select("*").order("sort_order"),
    db.from("feedback_events").select("*").order("created_at", { ascending: false }).limit(60),
  ]);
  const s = style as StyleProfile;
  const ps = (pillars ?? []) as ContentPillar[];
  const sampleRows = (samples ?? []) as WritingSample[];
  const referenceSampleCount = sampleRows.filter((w) => w.use_as_reference).length;
  const missingPersonalContext = !s?.personal_context?.trim();
  const insufficientSamples = referenceSampleCount < 5;

  return (
    <>
      <PageHeader title="Writing Profile" description="How the writing engine should sound like you — and what it has learned from your edits." />
      {(missingPersonalContext || insufficientSamples) && (
        <div className="mb-5 space-y-2.5">
          {missingPersonalContext && (
            <Notice tone="warn" title="Personal context is empty">
              The writer currently has zero personal facts about your role, background, or systems you build — so it can never ground posts in your real work.{" "}
              {tab !== "style" ? (
                <Link href="/profile?tab=style" className="font-medium underline">
                  Add your personal context →
                </Link>
              ) : (
                "Fill in the Personal context box below (never prefilled automatically)."
              )}
            </Notice>
          )}
          {insufficientSamples && (
            <Notice tone="warn" title={`Add more writing samples (${referenceSampleCount}/5 recommended active)`}>
              Without at least 5 reference posts in your real voice, drafts fall back to generic rhythm.{" "}
              {tab !== "samples" ? (
                <Link href="/profile?tab=samples" className="font-medium underline">
                  Bulk-paste your past posts →
                </Link>
              ) : (
                "Use “Paste my past posts” below to import 5–20 past posts at once."
              )}
            </Notice>
          )}
        </div>
      )}
      <Tabs active={tab} tabs={TABS.map((t) => ({ ...t, href: `/profile?tab=${t.key}`, count: t.key === "samples" ? sampleRows.length : undefined }))} />

      {tab === "style" && s && (
        <ActionForm action={updateStyleAction} className="grid gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader title="Voice" />
            <CardBody className="space-y-4">
              <Field label="Voice description" hint="Describe how you write. This is the writer's primary instruction.">
                <Textarea name="voice_description" rows={5} defaultValue={s.voice_description} />
              </Field>
              <Field label="Tone traits" hint="Comma-separated">
                <Input name="tone_traits" defaultValue={s.tone_traits.join(", ")} />
              </Field>
              <Field label="Guidelines" hint="One per line">
                <Textarea name="guidelines" rows={8} defaultValue={s.guidelines.join("\n")} />
              </Field>
              <Field label="Personal context" hint="The ONLY personal facts drafts may state about you (projects, role, background). Leave empty and drafts will never claim personal experience.">
                <Textarea name="personal_context" rows={4} defaultValue={s.personal_context} placeholder="e.g. I'm a data engineer working on streaming pipelines; I maintain a small open-source RAG evaluation tool called …" />
              </Field>
            </CardBody>
          </Card>
          <div className="space-y-6">
            <Card>
              <CardHeader title="Avoid" />
              <CardBody className="space-y-4">
                <Field label="Words & expressions to avoid" hint="Comma or newline separated. Checked deterministically on every draft.">
                  <Textarea name="avoid_phrases" rows={8} defaultValue={s.avoid_phrases.join(", ")} />
                </Field>
                <Field label="Patterns to avoid" hint="One per line">
                  <Textarea name="avoid_patterns" rows={6} defaultValue={s.avoid_patterns.join("\n")} />
                </Field>
              </CardBody>
            </Card>
            <Card>
              <CardHeader title="Format" />
              <CardBody className="space-y-4">
                <fieldset>
                  <legend className="mb-1.5 text-xs font-medium text-ink-soft">Preferred formats (first = default)</legend>
                  {POST_FORMATS.map((f) => (
                    <label key={f.value} className="flex items-start gap-2 py-1 text-sm">
                      <input type="checkbox" name="preferred_formats" value={f.value} defaultChecked={s.preferred_formats.includes(f.value)} className="mt-1" />
                      <span>
                        <span className="text-ink">{f.label}</span>
                        <span className="block text-xs text-ink-faint">{f.description}</span>
                      </span>
                    </label>
                  ))}
                </fieldset>
                <Field label="Target body length (characters)">
                  <Input type="number" name="max_length" min={300} max={3000} defaultValue={s.max_length} />
                </Field>
                <Field label="Emoji policy">
                  <Select name="emoji_policy" defaultValue={s.emoji_policy}>
                    <option value="none">None</option>
                    <option value="none_or_one">None or one</option>
                    <option value="sparing">Sparing (≤3)</option>
                  </Select>
                </Field>
                <SubmitButton variant="primary" className="w-full" pendingText="Saving…">
                  Save writing profile
                </SubmitButton>
              </CardBody>
            </Card>
          </div>
        </ActionForm>
      )}

      {tab === "samples" && (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="space-y-6">
            <Card className="h-fit">
              <CardHeader title="Paste my past posts" subtitle="Bulk-import 5–20 past LinkedIn posts at once" />
              <CardBody>
                <BulkSampleImport pillars={ps} />
              </CardBody>
            </Card>

            <Card className="h-fit">
              <CardHeader title="Add single sample" subtitle="An individual post, article, or note" />
              <CardBody>
                <ActionForm action={addSampleAction} className="space-y-3" resetOnSuccess>
                  <Field label="Title (optional)">
                    <Input name="title" />
                  </Field>
                  <Field label="Content">
                    <Textarea name="content" rows={7} required />
                  </Field>
                  <div className="grid grid-cols-2 gap-2">
                    <Field label="Kind">
                      <Select name="kind" defaultValue="linkedin_post">
                        <option value="linkedin_post">LinkedIn post</option>
                        <option value="article">Article</option>
                        <option value="note">Note</option>
                      </Select>
                    </Field>
                    <Field label="Pillar">
                      <Select name="pillar_id" defaultValue="">
                        <option value="">—</option>
                        {ps.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  </div>
                  <SubmitButton variant="secondary" className="w-full">
                    Add sample
                  </SubmitButton>
                </ActionForm>
              </CardBody>
            </Card>
          </div>
          <div className="space-y-3 lg:col-span-2">
            {!sampleRows.length ? (
              <EmptyState title="No writing samples yet" description="Use “Paste my past posts” on the left to import at least 5 of your best posts so the writer learns your real cadence. Approved drafts you edit are also added automatically." />
            ) : (
              sampleRows.map((w) => (
                <Card key={w.id} className="px-5 py-4">
                  <div className="mb-2 flex items-center gap-2">
                    <Badge tone={w.kind === "approved_draft" ? "accent" : "neutral"}>{w.kind.replace("_", " ")}</Badge>
                    {w.title && <span className="text-sm font-medium text-ink">{w.title}</span>}
                    <span className="ml-auto text-xs text-ink-faint">{relativeTime(w.created_at)}</span>
                  </div>
                  <p className="line-clamp-5 whitespace-pre-line text-sm text-ink-soft">{w.content}</p>
                  <div className="mt-3 flex gap-2">
                    <ActionForm action={sampleOpAction} hidden={{ sampleId: w.id, op: "toggle", value: String(!w.use_as_reference) }} showMessage={false}>
                      <SubmitButton size="sm" variant="ghost">{w.use_as_reference ? "✓ Used as reference" : "Not used — enable"}</SubmitButton>
                    </ActionForm>
                    <ActionForm action={sampleOpAction} hidden={{ sampleId: w.id, op: "delete" }} showMessage={false}>
                      <SubmitButton size="sm" variant="ghost" confirm="Delete this sample?">Delete</SubmitButton>
                    </ActionForm>
                  </div>
                </Card>
              ))
            )}
          </div>
        </div>
      )}

      {tab === "pillars" && (
        <div className="space-y-4">
          <p className="text-sm text-ink-soft">
            Priority scales relevance scores (AI/ML and CS/data are highest by default). Target share balances the mix of what gets drafted. Keywords drive relevance matching.
          </p>
          {ps.map((p) => (
            <Card key={p.id}>
              <ActionForm action={savePillarAction} hidden={{ pillarId: p.id }}>
                <CardBody className="grid gap-4 md:grid-cols-6">
                  <Field label="Name" className="md:col-span-2">
                    <Input name="name" defaultValue={p.name} required />
                  </Field>
                  <Field label="Priority (0–100)">
                    <Input type="number" name="priority" min={0} max={100} defaultValue={p.priority} />
                  </Field>
                  <Field label="Target share %">
                    <Input type="number" name="target_share_pct" min={0} max={100} defaultValue={Math.round(p.target_share * 100)} />
                  </Field>
                  <Field label="Hashtags" className="md:col-span-2">
                    <Input name="default_hashtags" defaultValue={p.default_hashtags.join(", ")} />
                  </Field>
                  <Field label="Description" className="md:col-span-6">
                    <Input name="description" defaultValue={p.description} />
                  </Field>
                  <Field label="Keywords (comma-separated)" className="md:col-span-6">
                    <Textarea name="keywords" rows={2} defaultValue={p.keywords.join(", ")} />
                  </Field>
                  <div className="flex items-center justify-between md:col-span-6">
                    <label className="flex items-center gap-2 text-sm text-ink-soft">
                      <input type="checkbox" name="active" defaultChecked={p.active} /> Active
                    </label>
                    <SubmitButton size="sm" variant="primary">Save</SubmitButton>
                  </div>
                </CardBody>
              </ActionForm>
              <div className="border-t border-line px-5 py-2">
                <ActionForm action={deletePillarAction} hidden={{ pillarId: p.id }} showMessage={false}>
                  <SubmitButton size="sm" variant="ghost" confirm={`Remove pillar "${p.name}"? Topics keep their data.`}>Remove pillar</SubmitButton>
                </ActionForm>
              </div>
            </Card>
          ))}
          <Card>
            <CardHeader title="Add a pillar" />
            <ActionForm action={savePillarAction} resetOnSuccess>
              <CardBody className="grid gap-4 md:grid-cols-6">
                <Field label="Name" className="md:col-span-2">
                  <Input name="name" required />
                </Field>
                <Field label="Priority">
                  <Input type="number" name="priority" min={0} max={100} defaultValue={50} />
                </Field>
                <Field label="Target share %">
                  <Input type="number" name="target_share_pct" min={0} max={100} defaultValue={10} />
                </Field>
                <Field label="Hashtags" className="md:col-span-2">
                  <Input name="default_hashtags" />
                </Field>
                <Field label="Description" className="md:col-span-6">
                  <Input name="description" />
                </Field>
                <Field label="Keywords" className="md:col-span-6">
                  <Textarea name="keywords" rows={2} />
                </Field>
                <input type="hidden" name="active" value="on" />
                <div className="md:col-span-6">
                  <SubmitButton variant="primary" size="sm">Add pillar</SubmitButton>
                </div>
              </CardBody>
            </ActionForm>
          </Card>
        </div>
      )}

      {tab === "learning" && s && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader
              title="Rules learned from your edits"
              subtitle="Injected into every writing prompt. Disable any you disagree with."
              action={
                <ActionForm action={learnNowAction}>
                  <SubmitButton size="sm" pendingText="Analysing…">Learn now</SubmitButton>
                </ActionForm>
              }
            />
            <CardBody className="space-y-3">
              {s.learned_rules.length === 0 && <p className="text-sm text-ink-faint">No rules yet. They appear after you edit and approve at least two drafts.</p>}
              {s.learned_rules.map((r, i) => (
                <div key={i} className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <p className={r.active ? "text-sm text-ink" : "text-sm text-ink-faint line-through"}>{r.rule}</p>
                    <p className="text-[11px] text-ink-faint">evidence: {r.evidence_count} edit(s)</p>
                  </div>
                  <ActionForm action={learnedRuleAction} hidden={{ index: String(i), op: "toggle" }} showMessage={false}>
                    <SubmitButton size="sm" variant="ghost">{r.active ? "Disable" : "Enable"}</SubmitButton>
                  </ActionForm>
                  <ActionForm action={learnedRuleAction} hidden={{ index: String(i), op: "delete" }} showMessage={false}>
                    <SubmitButton size="sm" variant="ghost">×</SubmitButton>
                  </ActionForm>
                </div>
              ))}
              <ActionForm action={learnedRuleAction} hidden={{ op: "add" }} className="flex gap-2 border-t border-line pt-3" resetOnSuccess>
                <Input name="rule" placeholder="Add your own rule, e.g. “Never open with a statistic”" />
                <SubmitButton size="sm">Add</SubmitButton>
              </ActionForm>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Phrases you keep removing" subtitle="Detected from your edits — accept to add them to the avoid list" />
            <CardBody className="space-y-2">
              {s.suggested_avoid_phrases.length === 0 && <p className="text-sm text-ink-faint">Nothing detected yet.</p>}
              {s.suggested_avoid_phrases.map((p) => (
                <div key={p.phrase} className="flex items-center gap-2">
                  <span className="flex-1 text-sm text-ink">“{p.phrase}”</span>
                  <span className="text-xs text-ink-faint">removed {p.count}×</span>
                  <ActionForm action={avoidSuggestionAction} hidden={{ phrase: p.phrase, op: "accept" }} showMessage={false}>
                    <SubmitButton size="sm">Avoid</SubmitButton>
                  </ActionForm>
                  <ActionForm action={avoidSuggestionAction} hidden={{ phrase: p.phrase, op: "dismiss" }} showMessage={false}>
                    <SubmitButton size="sm" variant="ghost">Dismiss</SubmitButton>
                  </ActionForm>
                </div>
              ))}
            </CardBody>
          </Card>

          <Card className="lg:col-span-2">
            <CardHeader title="Feedback history" subtitle="Your decisions and edits — the signal the system learns from" />
            <ul className="divide-y divide-line">
              {(feedback ?? []).map((f) => {
                const diff = (f.details as { diff?: { changed: boolean; length_ratio: number; similarity: number; removed_question_ending: boolean } })?.diff;
                return (
                  <li key={f.id} className="flex flex-wrap items-center gap-2 px-5 py-2.5 text-sm">
                    <Badge tone={f.kind.includes("rejected") ? "bad" : f.kind.includes("approved") ? "good" : "neutral"}>{String(f.kind).replace("_", " ")}</Badge>
                    {f.reason && <span className="text-ink-soft">“{f.reason}”</span>}
                    {diff && (
                      <span className="text-xs text-ink-faint">
                        {diff.changed ? `edited · kept ${Math.round(diff.similarity * 100)}% · length ×${diff.length_ratio}${diff.removed_question_ending ? " · removed closing question" : ""}` : "approved as generated"}
                      </span>
                    )}
                    <span className="ml-auto text-xs text-ink-faint">{relativeTime(f.created_at)}</span>
                  </li>
                );
              })}
              {!feedback?.length && <li className="px-5 py-4 text-sm text-ink-faint">No feedback yet.</li>}
            </ul>
          </Card>
        </div>
      )}
    </>
  );
}
