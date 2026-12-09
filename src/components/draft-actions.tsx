"use client";

import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Badge, Button, buttonClass, Field, Input, Select } from "@/components/ui";
import { POST_FORMATS, type DraftStatus, type PostFormat } from "@/lib/types";
import {
  addHashtagAction,
  approveDraftAction,
  cancelScheduleAction,
  markPublishedAction,
  regenerateDraftAction,
  rejectDraftAction,
  rerunQaAction,
  retryScheduleAction,
  scheduleDraftAction,
  toggleHashtagAction,
  toggleMentionAction,
  unapproveDraftAction,
  updateDraftImageAction,
} from "@/app/actions/drafts";

export function ReviewActions({ draftId, status, qaPassed, format }: { draftId: string; status: DraftStatus; qaPassed: boolean; format: PostFormat }) {
  const reviewable = ["pending_review", "qa_failed", "failed"].includes(status);
  const [showReject, setShowReject] = useState(false);
  if (!reviewable) return null;
  return (
    <div className="space-y-5">
      <ActionForm action={approveDraftAction} hidden={{ draftId }} className="space-y-3">
        {!qaPassed && (
          <label className="flex items-start gap-2 rounded-lg border border-[#f0e0b8] bg-warn-soft/60 p-3 text-xs text-ink-soft">
            <input type="checkbox" name="acknowledge" className="mt-0.5" />
            <span>
              QA did not pass. I have personally verified the flagged claims and accept responsibility for publishing this draft.
            </span>
          </label>
        )}
        <SubmitButton variant="primary" className="w-full" pendingText="Approving & scheduling…">
          Approve &amp; auto-schedule
        </SubmitButton>
        <p className="text-[11px] text-ink-faint">Approves the exact text + hashtags and automatically schedules it for the next optimal LinkedIn slot (Tue–Thu at your preferred hour). You can move or cancel it anytime.</p>
      </ActionForm>

      <div className="grid grid-cols-2 gap-2">
        <ActionForm action={rerunQaAction} hidden={{ draftId }}>
          <SubmitButton size="sm" className="w-full" pendingText="Checking…">
            Re-run QA
          </SubmitButton>
        </ActionForm>
        <Button size="sm" variant="danger" type="button" onClick={() => setShowReject((v) => !v)}>
          Reject…
        </Button>
      </div>
      {showReject && (
        <ActionForm action={rejectDraftAction} hidden={{ draftId }} className="space-y-2">
          <Field label="Reason (helps the system learn)">
            <Input name="reason" maxLength={500} placeholder="e.g. topic too incremental, tone off" />
          </Field>
          <SubmitButton size="sm" variant="danger" className="w-full">
            Confirm rejection
          </SubmitButton>
        </ActionForm>
      )}

      <details className="rounded-lg border border-line p-3">
        <summary className="cursor-pointer text-sm font-medium text-ink">Regenerate</summary>
        <ActionForm action={regenerateDraftAction} hidden={{ draftId }} className="mt-3 space-y-3">
          <Field label="Format">
            <Select name="format" defaultValue={format}>
              {POST_FORMATS.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="What should change?" hint="The last QA issues are always included automatically.">
            <Input name="instruction" maxLength={500} placeholder="e.g. lead with the latency result; less hedging in the opening" />
          </Field>
          <SubmitButton size="sm" className="w-full" pendingText="Rewriting & checking…">
            Regenerate draft
          </SubmitButton>
        </ActionForm>
      </details>
    </div>
  );
}

export function PublishActions({
  draftId,
  status,
  finalText,
  defaultWhen,
  schedule,
  linkedinReady,
}: {
  draftId: string;
  status: DraftStatus;
  finalText: string;
  defaultWhen: string;
  schedule: { id: string; status: string; scheduledForLocal: string; method: string; last_error: string | null } | null;
  linkedinReady: boolean;
}) {
  const [copied, setCopied] = useState(false);
  if (!["approved", "scheduled", "publishing", "failed"].includes(status) && !(schedule && schedule.status === "needs_attention")) return null;

  const copy = async () => {
    await navigator.clipboard.writeText(finalText);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="space-y-5">
      {schedule && ["scheduled", "needs_attention", "failed"].includes(schedule.status) && (
        <div className="rounded-lg border border-line bg-stone-50 p-3 text-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-ink">{schedule.scheduledForLocal.replace("T", " ")}</span>
            <Badge tone={schedule.status === "scheduled" ? "good" : "warn"}>{schedule.status === "needs_attention" ? "needs attention" : schedule.status}</Badge>
          </div>
          <p className="mt-1 text-xs text-ink-soft">{schedule.method === "api" ? "Publishes automatically via the LinkedIn API." : "Reminder only — publish manually, then mark as published."}</p>
          {schedule.last_error && <p className="mt-2 text-xs text-bad">{schedule.last_error}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            {schedule.status === "scheduled" && (
              <ActionForm action={cancelScheduleAction} hidden={{ draftId, scheduleId: schedule.id }}>
                <SubmitButton size="sm" variant="ghost">Cancel schedule</SubmitButton>
              </ActionForm>
            )}
            {["needs_attention", "failed"].includes(schedule.status) && (
              <ActionForm action={retryScheduleAction} hidden={{ draftId, scheduleId: schedule.id }} className="space-y-2">
                <label className="flex items-start gap-2 text-xs text-ink-soft">
                  <input type="checkbox" name="confirmChecked" className="mt-0.5" />
                  I checked my LinkedIn profile and this post does not exist.
                </label>
                <SubmitButton size="sm">Retry publishing</SubmitButton>
              </ActionForm>
            )}
          </div>
        </div>
      )}

      {status !== "publishing" && (
        <ActionForm action={scheduleDraftAction} hidden={{ draftId }} className="space-y-2">
          <Field label={schedule?.status === "scheduled" ? "Reschedule" : "Schedule"} hint={linkedinReady ? "Published automatically by the publishing workflow at this time." : "LinkedIn publishing is pending — this creates a reminder in your calendar."}>
            <Input type="datetime-local" name="when" defaultValue={schedule?.scheduledForLocal ?? defaultWhen} required />
          </Field>
          <SubmitButton size="sm" variant="primary" className="w-full" pendingText="Scheduling…">
            {schedule?.status === "scheduled" ? "Update schedule" : "Schedule post"}
          </SubmitButton>
        </ActionForm>
      )}

      <div className="space-y-2 border-t border-line pt-4">
        <p className="text-xs font-medium text-ink-soft">Manual / export</p>
        <div className="flex gap-2">
          <Button size="sm" type="button" onClick={copy} className="flex-1">
            {copied ? "Copied ✓" : "Copy final text"}
          </Button>
          <a href="https://www.linkedin.com/feed/" target="_blank" rel="noopener noreferrer" className={buttonClass("secondary", "sm", "flex-1")}>
            Open LinkedIn
          </a>
        </div>
        <p className="text-[11px] text-ink-faint">Plain-text mentions don’t create tags — tag accounts in LinkedIn’s composer if you post manually.</p>
        <ActionForm action={markPublishedAction} hidden={{ draftId }} className="space-y-2 pt-1">
          <Input name="postUrl" placeholder="https://www.linkedin.com/feed/update/urn:li:share:… (optional)" />
          <SubmitButton size="sm" className="w-full" confirm="Record this draft as published on LinkedIn?">
            Mark as published
          </SubmitButton>
        </ActionForm>
      </div>

      {status === "approved" && (
        <ActionForm action={unapproveDraftAction} hidden={{ draftId }}>
          <SubmitButton size="sm" variant="ghost" className="w-full">
            Move back to review
          </SubmitButton>
        </ActionForm>
      )}
    </div>
  );
}

export function HashtagList({ draftId, editable, tags }: { draftId: string; editable: boolean; tags: { id: string; tag: string; reason: string; accepted: boolean }[] }) {
  return (
    <div className="space-y-3">
      {tags.length === 0 && <p className="text-xs text-ink-faint">No hashtags suggested.</p>}
      <ul className="space-y-2">
        {tags.map((t) => (
          <li key={t.id} className="flex items-start gap-2">
            <ActionForm action={toggleHashtagAction} hidden={{ draftId, suggestionId: t.id, accepted: String(!t.accepted) }} showMessage={false}>
              <button
                type="submit"
                disabled={!editable}
                className={`mt-0.5 rounded-md border px-1.5 py-0.5 text-xs font-medium disabled:cursor-not-allowed ${t.accepted ? "border-[#cfdcf0] bg-accent-soft text-accent" : "border-line text-ink-faint line-through"}`}
                title={t.accepted ? "Click to exclude" : "Click to include"}
              >
                #{t.tag}
              </button>
            </ActionForm>
            <p className="text-xs leading-relaxed text-ink-soft">{t.reason}</p>
          </li>
        ))}
      </ul>
      {editable && (
        <ActionForm action={addHashtagAction} hidden={{ draftId }} className="flex gap-2" resetOnSuccess>
          <Input name="tag" placeholder="AddHashtag" className="h-8 text-xs" />
          <SubmitButton size="sm">Add</SubmitButton>
        </ActionForm>
      )}
      <p className="text-[11px] text-ink-faint">2–4 hashtags are appended at the end when published.</p>
    </div>
  );
}

export function DraftImageControl({
  draftId,
  imageUrl,
  imageAlt,
  editable,
}: {
  draftId: string;
  imageUrl: string | null;
  imageAlt: string | null;
  editable: boolean;
}) {
  return (
    <div className="space-y-3">
      <div className="overflow-hidden rounded-lg border border-line bg-stone-50">
        {/* eslint-disable-next-line @next/next/no-img-element -- external custom image or 1080x1350 bespoke 4:5 infographic */}
        <img src={imageUrl || `/api/og/draft/${draftId}`} alt={imageAlt ?? "Draft infographic"} className="max-h-96 w-full object-contain" />
      </div>
      {imageUrl ? (
        <p className="text-[11px] text-ink-faint">
          Primary visual selected from the source article — uploaded automatically via LinkedIn Images API on publish.
        </p>
      ) : (
        <p className="text-[11px] text-ink-faint">
          No figure or photo in the source — this minimal editorial poster will be uploaded unless you paste a custom image URL below.
        </p>
      )}
      {editable && (
        <ActionForm action={updateDraftImageAction} hidden={{ draftId }} className="space-y-2">
          <Field label="Image URL (JPG, PNG, or GIF)">
            <Input name="imageUrl" type="url" defaultValue={imageUrl ?? ""} placeholder="https://..." className="h-8 text-xs" />
          </Field>
          <Field label="Alt text (optional, ≤120 chars)">
            <Input name="imageAlt" defaultValue={imageAlt ?? ""} maxLength={120} placeholder="Brief description of the diagram or photo" className="h-8 text-xs" />
          </Field>
          <div className="flex gap-2">
            <SubmitButton size="sm" variant="secondary" className="flex-1" pendingText="Saving…">
              Save image
            </SubmitButton>
            {imageUrl && (
              <SubmitButton size="sm" variant="ghost" name="clear" value="true" pendingText="Removing…">
                Remove
              </SubmitButton>
            )}
          </div>
        </ActionForm>
      )}
    </div>
  );
}

export function MentionList({
  draftId,
  editable,
  mentions,
}: {
  draftId: string;
  editable: boolean;
  mentions: { id: string; accepted: boolean; reason: string; evidence: string | null; name: string; entityType: string; linkedinUrl: string; linkable: boolean }[];
}) {
  if (!mentions.length) return <p className="text-xs text-ink-faint">No relevant accounts from your registry appear in the source material.</p>;
  return (
    <ul className="space-y-3">
      {mentions.map((m) => (
        <li key={m.id} className="text-xs">
          <div className="flex items-center gap-2">
            <a href={m.linkedinUrl} target="_blank" rel="noopener noreferrer" className="font-medium text-ink hover:text-accent">
              {m.name}
            </a>
            <Badge>{m.entityType}</Badge>
            {m.linkable ? <Badge tone="good">URN verified</Badge> : <Badge tone="warn" title="Without a verified URN this cannot become a real LinkedIn mention">no verified URN</Badge>}
          </div>
          <p className="mt-1 text-ink-soft">{m.reason}</p>
          {m.evidence && <p className="mt-0.5 text-ink-faint">{m.evidence}</p>}
          {m.linkable && (
            <ActionForm action={toggleMentionAction} hidden={{ draftId, suggestionId: m.id, accepted: String(!m.accepted) }}>
              <SubmitButton size="sm" variant={m.accepted ? "secondary" : "ghost"} className="mt-1.5" disabled={!editable}>
                {m.accepted ? "✓ Will be tagged — remove" : "Tag this account"}
              </SubmitButton>
            </ActionForm>
          )}
        </li>
      ))}
    </ul>
  );
}
