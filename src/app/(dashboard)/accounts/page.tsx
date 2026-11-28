import { requireUser } from "@/lib/auth";
import type { AccountRegistryEntry } from "@/lib/types";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Badge, Card, CardBody, CardHeader, EmptyState, ExternalLink, Field, Input, Notice, PageHeader, Select, Textarea } from "@/components/ui";
import { deleteAccountAction, saveAccountAction } from "@/app/actions/accounts";

export const metadata = { title: "Account Registry" };

function AccountFields({ a }: { a?: AccountRegistryEntry }) {
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <Field label="Name (as it appears in text)">
        <Input name="name" defaultValue={a?.name} required />
      </Field>
      <Field label="Type">
        <Select name="entity_type" defaultValue={a?.entity_type ?? "organization"}>
          <option value="organization">Organization</option>
          <option value="person">Person</option>
        </Select>
      </Field>
      <Field label="LinkedIn profile URL" className="md:col-span-2">
        <Input name="linkedin_url" type="url" defaultValue={a?.linkedin_url} required placeholder="https://www.linkedin.com/company/…" />
      </Field>
      <Field label="Aliases (comma-separated)" hint="Other names used in sources, e.g. “Indian Space Research Organisation”">
        <Input name="aliases" defaultValue={a?.aliases.join(", ")} />
      </Field>
      <Field label="Topics (comma-separated)">
        <Input name="topics" defaultValue={a?.topics.join(", ")} />
      </Field>
      <Field label="Entity URN (optional)" hint="Only from an official source — never guessed">
        <Input name="entity_urn" defaultValue={a?.entity_urn ?? ""} placeholder="urn:li:organization:12345" />
      </Field>
      <Field label="How was the URN verified?">
        <Input name="urn_verification_note" defaultValue={a?.urn_verification_note ?? ""} placeholder="e.g. organizationId from LinkedIn Page admin URL" />
      </Field>
      <label className="flex items-center gap-2 text-sm text-ink-soft md:col-span-2">
        <input type="checkbox" name="urn_verified" defaultChecked={a?.urn_verified} /> I have verified this URN belongs to this account (enables real mentions)
      </label>
      <Field label="Why recommend mentioning this account?" className="md:col-span-2">
        <Textarea name="reason" rows={2} defaultValue={a?.reason} />
      </Field>
    </div>
  );
}

export default async function AccountsPage() {
  const { db } = await requireUser();
  const { data: accounts } = await db.from("account_registry").select("*").order("name");

  return (
    <>
      <PageHeader
        title="Account Registry"
        description="People and organisations you may tag. Mentions are suggested only when an account genuinely appears in a post's source material, and only accounts with a verified URN can become real LinkedIn mentions."
      />
      <div className="mb-6">
        <Notice tone="accent" title="About LinkedIn entity URNs">
          LinkedIn mentions require the entity&apos;s URN (e.g. <code className="font-mono">urn:li:organization:1337</code>). Plain-text “@Name” does not create a tag. Organisation IDs are visible to Page admins and via LinkedIn&apos;s Organization APIs (which need additional permissions); person URNs are generally not available without restricted access. The system never invents or infers URNs — unverified accounts are shown as suggestions you can tag manually in LinkedIn.
        </Notice>
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-2">
          {!accounts?.length && <EmptyState title="No accounts yet" description="Add organisations like research labs, agencies or open-source projects you often write about." />}
          {(accounts as AccountRegistryEntry[] | null)?.map((a) => (
            <Card key={a.id}>
              <details>
                <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 px-5 py-4">
                  <span className="font-medium text-ink">{a.name}</span>
                  <Badge>{a.entity_type}</Badge>
                  {a.urn_verified ? <Badge tone="good">URN verified</Badge> : a.entity_urn ? <Badge tone="warn">URN unverified</Badge> : <Badge>no URN</Badge>}
                  <span className="truncate text-xs text-ink-faint">{a.topics.join(" · ")}</span>
                  <ExternalLink href={a.linkedin_url} className="ml-auto text-xs">Profile</ExternalLink>
                </summary>
                <CardBody className="border-t border-line">
                  <ActionForm action={saveAccountAction} hidden={{ accountId: a.id }} className="space-y-3">
                    <AccountFields a={a} />
                    <div className="flex justify-between">
                      <SubmitButton size="sm" variant="primary">Save</SubmitButton>
                    </div>
                  </ActionForm>
                  <ActionForm action={deleteAccountAction} hidden={{ accountId: a.id }} className="mt-2">
                    <SubmitButton size="sm" variant="ghost" confirm={`Remove ${a.name}?`}>Remove</SubmitButton>
                  </ActionForm>
                </CardBody>
              </details>
            </Card>
          ))}
        </div>
        <Card className="h-fit">
          <CardHeader title="Add account" />
          <CardBody>
            <ActionForm action={saveAccountAction} className="space-y-3" resetOnSuccess>
              <AccountFields />
              <SubmitButton variant="primary" className="w-full">Add to registry</SubmitButton>
            </ActionForm>
          </CardBody>
        </Card>
      </div>
    </>
  );
}
