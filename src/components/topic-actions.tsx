"use client";

import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Button, Field, Input, Select, Textarea } from "@/components/ui";
import { POST_FORMATS, type TopicStatus } from "@/lib/types";
import { buildDossierAction, generateFromTopicAction, setTopicStatusAction, updateTopicNotesAction } from "@/app/actions/research";

export function TopicQuickActions({
  topicId,
  status,
  initialNote = "",
}: {
  topicId: string;
  status: TopicStatus;
  initialNote?: string;
}) {
  const [prompting, setPrompting] = useState(false);
  const [take, setTake] = useState(initialNote);

  return (
    <div className="flex flex-col items-end gap-2">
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
        {!prompting && (
          <Button size="sm" variant="secondary" type="button" onClick={() => setPrompting(true)}>
            Generate post
          </Button>
        )}
      </div>

      {prompting && (
        <ActionForm
          action={generateFromTopicAction}
          hidden={{ topicId }}
          className="w-80 rounded-lg border border-line bg-surface p-3 shadow-sm"
        >
          <Field
            label="My take (lead with this opinion)"
            hint="One line on what you actually think or noticed. Saved as your topic note before drafting."
          >
            <Input
              name="topicNote"
              value={take}
              onChange={(e) => setTake(e.target.value)}
              placeholder="e.g. Latency wins matter less here than predictable memory bounds"
              maxLength={500}
              autoFocus
            />
          </Field>
          <div className="mt-2.5 flex items-center justify-end gap-1.5">
            <Button size="sm" variant="ghost" type="button" onClick={() => setPrompting(false)}>
              Cancel
            </Button>
            <SubmitButton size="sm" variant="primary" pendingText="Researching & writing…">
              {take.trim() ? "Draft with my take" : "Draft without take"}
            </SubmitButton>
          </div>
        </ActionForm>
      )}
    </div>
  );
}

export function TopicDetailActions({ topicId, hasDossier, notes }: { topicId: string; hasDossier: boolean; notes: string }) {
  return (
    <div className="space-y-6">
      <ActionForm action={generateFromTopicAction} hidden={{ topicId }} className="space-y-3">
        <Field
          label="My take (primary angle)"
          hint="One-line opinion or angle to lead with. Saved to your topic notes before drafting."
        >
          <Input name="topicNote" defaultValue={notes} maxLength={1000} placeholder="What do you actually think about this?" />
        </Field>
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
        <Field label="Extra style instruction (optional)" hint="E.g. “keep to two short paragraphs”. Facts still come only from the dossier.">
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
        <Field label="Extended notes on this topic" hint="Personal context the writer may use (e.g. “I built a small RAG evaluator last month”). Without notes, drafts will never claim personal experience.">
          <Textarea name="notes" rows={4} defaultValue={notes} maxLength={4000} />
        </Field>
        <SubmitButton size="sm">Save notes</SubmitButton>
      </ActionForm>
    </div>
  );
}
