"use client";

import { ActionForm, SubmitButton } from "@/components/action-form";
import { Input } from "@/components/ui";
import { scheduleDraftAction } from "@/app/actions/drafts";

export function RescheduleForm({ draftId, when }: { draftId: string; when: string }) {
  return (
    <ActionForm action={scheduleDraftAction} hidden={{ draftId }} className="flex items-center gap-2">
      <Input type="datetime-local" name="when" defaultValue={when} className="h-8 text-xs" required />
      <SubmitButton size="sm" pendingText="…">Move</SubmitButton>
    </ActionForm>
  );
}
