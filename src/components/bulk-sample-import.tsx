"use client";

import { useMemo, useState } from "react";
import { bulkImportSamplesAction } from "@/app/actions/profile";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Badge, Field, Select, Textarea } from "@/components/ui";
import { parseBulkPastPosts } from "@/lib/sample-import";
import type { ContentPillar } from "@/lib/types";

export function BulkSampleImport({ pillars }: { pillars: Pick<ContentPillar, "id" | "name">[] }) {
  const [raw, setRaw] = useState("");
  const parsed = useMemo(() => parseBulkPastPosts(raw), [raw]);

  return (
    <ActionForm
      action={bulkImportSamplesAction}
      className="space-y-3"
      resetOnSuccess
      onSuccess={() => setRaw("")}
    >
      <Field
        label="Paste my past posts"
        hint="Separate multiple posts with a line containing --- (or leave two blank lines between posts). Single blank lines inside a post are kept."
      >
        <Textarea
          name="content"
          rows={12}
          value={raw}
          onChange={(e) => setRaw(e.target.value)}
          placeholder={"First past post paragraph one.\n\nFirst past post paragraph two.\n\n---\n\nSecond past post paragraph one."}
          required
        />
      </Field>
      <div className="flex items-center justify-between text-xs text-ink-soft">
        <span>Detected posts (40+ chars each):</span>
        <Badge tone={parsed.length >= 5 ? "good" : parsed.length > 0 ? "accent" : "neutral"}>
          {parsed.length} post{parsed.length === 1 ? "" : "s"}
        </Badge>
      </div>
      <Field label="Default pillar (optional)">
        <Select name="pillar_id" defaultValue="">
          <option value="">Unassigned</option>
          {pillars.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
      </Field>
      <SubmitButton variant="primary" className="w-full" disabled={parsed.length === 0} pendingText="Importing…">
        Import {parsed.length > 0 ? `${parsed.length} post${parsed.length === 1 ? "" : "s"}` : "past posts"}
      </SubmitButton>
    </ActionForm>
  );
}
