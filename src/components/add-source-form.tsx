"use client";

import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Field, Input, Select } from "@/components/ui";
import { addSourceAction } from "@/app/actions/sources";

interface ConnectorInfo {
  id: string;
  label: string;
  description: string;
  defaultCredibility: string;
  fields: { key: string; label: string; type: string; required?: boolean; placeholder?: string; help?: string }[];
}

export function AddSourceForm({ connectors, pillars }: { connectors: ConnectorInfo[]; pillars: { id: string; name: string }[] }) {
  const [type, setType] = useState(connectors[0]?.id ?? "rss");
  const c = connectors.find((x) => x.id === type)!;
  return (
    <ActionForm action={addSourceAction} className="space-y-3" resetOnSuccess>
      <Field label="Connector type" hint={c.description}>
        <Select name="connector" value={type} onChange={(e) => setType(e.target.value)}>
          {connectors.map((x) => (
            <option key={x.id} value={x.id}>
              {x.label}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Name">
        <Input name="name" required placeholder="e.g. ISRO press releases" />
      </Field>
      {c.fields.map((f) =>
        f.type === "boolean" ? (
          <label key={f.key} className="flex items-center gap-2 text-sm text-ink-soft">
            <input type="checkbox" name={`cfg_${f.key}`} /> {f.label}
          </label>
        ) : (
          <Field key={`${type}-${f.key}`} label={f.label + (f.required ? "" : " (optional)")} hint={f.help}>
            <Input name={`cfg_${f.key}`} type={f.type === "number" ? "number" : f.type === "url" ? "url" : "text"} required={f.required} placeholder={f.placeholder} />
          </Field>
        ),
      )}
      <div className="grid grid-cols-2 gap-2">
        <Field label="Credibility">
          <Select name="credibility" key={type} defaultValue={c.defaultCredibility}>
            <option value="primary">Primary (originator)</option>
            <option value="reputable">Reputable publication</option>
            <option value="community">Community / aggregator</option>
          </Select>
        </Field>
        <Field label="Max items per run">
          <Input name="max_items_per_run" type="number" min={1} max={100} defaultValue={15} />
        </Field>
      </div>
      <Field label="Pillar (optional)">
        <Select name="pillar_id" defaultValue="">
          <option value="">Auto (by keywords)</option>
          {pillars.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
      </Field>
      <label className="flex items-center gap-2 text-sm text-ink-soft">
        <input type="checkbox" name="test" defaultChecked /> Fetch once now to verify it works
      </label>
      <SubmitButton variant="primary" className="w-full" pendingText="Adding…">
        Add source
      </SubmitButton>
    </ActionForm>
  );
}
