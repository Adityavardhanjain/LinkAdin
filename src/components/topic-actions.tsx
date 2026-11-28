"use client";

import { ActionForm, SubmitButton } from "@/components/action-form";
import { Field, Input, Select, Textarea } from "@/components/ui";
import { POST_FORMATS, type TopicStatus } from "@/lib/types";
import { buildDossierAction, generateFromTopicAction, setTopicStatusAction, updateTopicNotesAction } from "@/app/actions/research";

export function TopicQuickActions({ topicId, status }: { topicId: string; status: TopicStatus }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {status !== "saved" && status !== "rejected" && (
        <ActionForm action={setTopicStatusAction} hidden={{ topicId, op: "save" }} showMessage={false}>
          <SubmitButton size="sm" variant="ghost">Save</SubmitButton>
        </ActionForm>
      )}
      {status !== "rejected" ? (
        <ActionForm action={setTopicStatusAction} hidden={{ topicId, op: "reject" }} showMessage={false}>
          <SubmitButton size="sm" variant="ghost">Reject</SubmitButton>
        </ActionForm>
      ) : (
        <ActionForm action={setTopicStatusAction} hidden={{ topicId, op: "restore" }} showMessage={false}>
          <SubmitButton size="sm" variant="ghost">Restore</SubmitButton>
        </ActionForm>
      )}
      <ActionForm action={generateFromTopicAction} hidden={{ topicId }} className="flex items-center gap-1.5">
        <SubmitButton size="sm" variant="secondary" pendingText="Researching & writing…">
          Generate post
        </SubmitButton>
      </ActionForm>
    </div>
  );
}

export function TopicDetailActions({ topicId, hasDossier, notes }: { topicId: string; hasDossier: boolean; notes: string }) {
  return (
    <div className="space-y-6">
      <ActionForm action={generateFromTopicAction} hidden={{ topicId }} className="space-y-3">
        <Field label="Format">
          <Select name="format" defaultValue="">
            <option value="">Profile default</option>
            {POST_FORMATS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Angle or instruction (optional)" hint="E.g. “focus on the inference-cost trade-off”. Not a place for facts — facts come from the dossier.">
          <Input name="instruction" maxLength={500} />
        </Field>
        <SubmitButton variant="primary" pendingText={hasDossier ? "Writing & checking…" : "Researching, writing & checking…"} className="w-full">
          Generate post
        </SubmitButton>
        <p className="text-[11px] text-ink-faint">Takes 30–90 seconds: draft → editorial QA → one automatic revision if needed.</p>
      </ActionForm>

      <ActionForm action={buildDossierAction} hidden={{ topicId }}>
        <SubmitButton variant="secondary" pendingText="Retrieving & verifying sources…" className="w-full">
          {hasDossier ? "Rebuild research dossier" : "Build research dossier"}
        </SubmitButton>
      </ActionForm>

      <ActionForm action={updateTopicNotesAction} hidden={{ topicId }} className="space-y-2">
        <Field label="Your notes on this topic" hint="Personal context the writer may use (e.g. “I built a small RAG evaluator last month”). Without notes, drafts will never claim personal experience.">
          <Textarea name="notes" rows={4} defaultValue={notes} maxLength={4000} />
        </Field>
        <SubmitButton size="sm">Save notes</SubmitButton>
      </ActionForm>
    </div>
  );
}
