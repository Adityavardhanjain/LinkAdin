"use client";

import { ActionForm, SubmitButton } from "@/components/action-form";
import { collectNowAction, generateNowAction, rankNowAction, researchNowAction } from "@/app/actions/pipeline";

/** Manual triggers for each pipeline stage (the same stages n8n runs on schedule). */
export function PipelineControls({ compact = false }: { compact?: boolean }) {
  const stages = [
    { action: collectNowAction, label: "Collect", pending: "Collecting…", hint: "Fetch all enabled sources" },
    { action: rankNowAction, label: "Rank", pending: "Ranking…", hint: "Score new topics" },
    { action: researchNowAction, label: "Research", pending: "Researching…", hint: "Build dossiers for the top shortlisted topics" },
    { action: generateNowAction, label: "Draft", pending: "Drafting…", hint: "Draft eligible topics (may produce none)" },
  ];
  return (
    <div className={compact ? "flex flex-wrap gap-2" : "grid grid-cols-2 gap-2 sm:grid-cols-4"}>
      {stages.map((s, i) => (
        <ActionForm key={s.label} action={s.action} className="min-w-0">
          <SubmitButton size="sm" variant={i === 0 ? "primary" : "secondary"} pendingText={s.pending} className="w-full">
            <span className="text-ink-faint">{i + 1}</span> {s.label}
          </SubmitButton>
          {!compact && <p className="mt-1 text-[11px] text-ink-faint">{s.hint}</p>}
        </ActionForm>
      ))}
    </div>
  );
}
