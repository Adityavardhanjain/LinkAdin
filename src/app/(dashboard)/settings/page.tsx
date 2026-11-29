import { requireUser } from "@/lib/auth";
import { getLinkedInConfig, isLinkedInConfigured, isLlmConfigured } from "@/lib/env";
import { daysUntil, formatDate } from "@/lib/dates";
import type { UserPreferences } from "@/lib/types";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Badge, buttonClass, Card, CardBody, CardHeader, Field, Input, Notice, PageHeader } from "@/components/ui";
import { disconnectLinkedInAction, updateCadenceAction, updateScoringAction } from "@/app/actions/settings";
import { DIMENSIONS, normalizeWeights } from "@/server/services/scoring";
import { getConnectionStatus } from "@/server/services/publishing/tokens";

export const metadata = { title: "Settings" };

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ linkedin?: string; linkedin_error?: string }> }) {
  const sp = await searchParams;
  const { db, user } = await requireUser();
  const [{ data: prefsRow }, conn] = await Promise.all([db.from("user_preferences").select("*").single(), getConnectionStatus(user.id)]);
  const prefs = prefsRow as UserPreferences;
  const weights = normalizeWeights(prefs.scoring_weights);
  const liConfigured = isLinkedInConfigured();
  let liVersion: string | null = null;
  let liScopes: string[] = [];
  try {
    const cfg = getLinkedInConfig();
    liVersion = cfg.apiVersion;
    liScopes = cfg.scopes;
  } catch {
    /* not configured */
  }
  const daysLeft = conn.expiresAt ? daysUntil(conn.expiresAt) : null;

  return (
    <>
      <PageHeader title="Settings" description="Scoring, cadence and integrations." />

      {sp.linkedin === "connected" && <div className="mb-6"><Notice tone="good" title="LinkedIn connected">Tokens were encrypted and stored server-side.</Notice></div>}
      {sp.linkedin_error && <div className="mb-6"><Notice tone="bad" title="LinkedIn connection failed">{sp.linkedin_error}</Notice></div>}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="LinkedIn publishing" subtitle="Official Posts API with OAuth 2.0 — no browser automation" />
          <CardBody className="space-y-4 text-sm">
            {!liConfigured ? (
              <Notice tone="warn" title="Pending configuration">
                Set <code className="font-mono">LINKEDIN_CLIENT_ID</code>, <code className="font-mono">LINKEDIN_CLIENT_SECRET</code>, <code className="font-mono">LINKEDIN_REDIRECT_URI</code>, <code className="font-mono">LINKEDIN_API_VERSION</code> and <code className="font-mono">TOKEN_ENCRYPTION_KEY</code>. Until then, use the export workflow: copy the approved text, post it yourself, then “Mark as published”. See README → LinkedIn OAuth.
              </Notice>
            ) : conn.connected ? (
              <div className="space-y-2">
                <p>
                  Connected as <span className="font-medium text-ink">{conn.memberName ?? conn.memberUrn}</span>{" "}
                  {conn.expired ? <Badge tone="bad">token expired</Badge> : daysLeft !== null && daysLeft < 7 ? <Badge tone="warn">expires in {daysLeft}d</Badge> : <Badge tone="good">active</Badge>}
                </p>
                <p className="text-xs text-ink-faint">Token expires {formatDate(conn.expiresAt, prefs.timezone)} · scopes: {conn.scopes.join(", ") || "(not reported)"}</p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <Badge tone={conn.canPost ? "good" : "bad"}>{conn.canPost ? "can publish" : "cannot publish"}</Badge>
                  <Badge tone={conn.canReadAnalytics ? "good" : "neutral"}>{conn.canReadAnalytics ? "analytics available" : "analytics unavailable"}</Badge>
                </div>
                <div className="flex gap-2 pt-2">
                  <a href="/api/linkedin/connect" className={buttonClass("secondary", "sm")}>Reconnect</a>
                  <ActionForm action={disconnectLinkedInAction}>
                    <SubmitButton size="sm" variant="danger" confirm="Disconnect LinkedIn and delete stored tokens?">Disconnect</SubmitButton>
                  </ActionForm>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <p className="text-ink-soft">Configured (API version {liVersion}, scopes: {liScopes.join(" ")}). Not connected yet.</p>
                <a href="/api/linkedin/connect" className={buttonClass("primary", "sm")}>Connect LinkedIn</a>
              </div>
            )}
            <p className="text-xs text-ink-faint">
              {prefs.require_human_approval
                ? "Manual approval is ON. The publishing workflow only processes drafts you approved and scheduled."
                : "Full autopilot is ON. Drafts that pass every editorial QA gate are automatically approved and scheduled for the next optimal weekday slot. Drafts that fail QA are still held back."}
            </p>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Integrations status" />
          <CardBody className="space-y-2 text-sm">
            <p className="flex items-center justify-between">LLM provider <Badge tone={isLlmConfigured() ? "good" : "bad"}>{isLlmConfigured() ? `${process.env.LLM_PROVIDER} · ${process.env.LLM_MODEL}` : "not configured"}</Badge></p>
            {isLlmConfigured() && (process.env.LLM_MODEL_WRITER || process.env.LLM_MODEL_EVALUATOR) && (
              <p className="text-xs text-ink-faint">Writer: {process.env.LLM_MODEL_WRITER || process.env.LLM_MODEL} · Evaluator: {process.env.LLM_MODEL_EVALUATOR || process.env.LLM_MODEL}</p>
            )}
            <p className="flex items-center justify-between">Automation secret (n8n) <Badge tone={process.env.AUTOMATION_API_SECRET ? "good" : "warn"}>{process.env.AUTOMATION_API_SECRET ? "set" : "not set"}</Badge></p>
            <p className="flex items-center justify-between">Owner user id <Badge tone={process.env.OWNER_USER_ID === user.id ? "good" : "warn"}>{process.env.OWNER_USER_ID === user.id ? "matches you" : "set OWNER_USER_ID to your id"}</Badge></p>
            {process.env.OWNER_USER_ID !== user.id && <p className="font-mono text-[11px] text-ink-faint">Your user id: {user.id}</p>}
            <p className="flex items-center justify-between">GitHub token <Badge tone={process.env.GITHUB_TOKEN ? "good" : "neutral"}>{process.env.GITHUB_TOKEN ? "set" : "optional"}</Badge></p>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Topic scoring" subtitle="Weights are normalised to 100%. Gates are enforced regardless of score." />
          <CardBody>
            <ActionForm action={updateScoringAction} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                {DIMENSIONS.map((d) => (
                  <Field key={d.key} label={`${d.label} (%)`} hint={d.description}>
                    <Input type="number" name={`w_${d.key}`} min={0} max={100} step={1} defaultValue={Math.round(weights[d.key] * 100)} />
                  </Field>
                ))}
              </div>
              <div className="grid grid-cols-3 gap-3 border-t border-line pt-4">
                <Field label="Eligibility threshold" hint="Default 80">
                  <Input type="number" name="eligibility_threshold" min={50} max={100} defaultValue={prefs.eligibility_threshold} />
                </Field>
                <Field label="Shortlist threshold" hint="Worth researching">
                  <Input type="number" name="shortlist_threshold" min={0} max={100} defaultValue={prefs.shortlist_threshold} />
                </Field>
                <Field label="Min research quality" hint="Mandatory gate">
                  <Input type="number" name="min_research_quality" min={40} max={100} defaultValue={prefs.min_research_quality} />
                </Field>
              </div>
              <SubmitButton variant="primary">Save scoring</SubmitButton>
            </ActionForm>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Cadence" subtitle="Quality over frequency" />
          <CardBody>
            <ActionForm action={updateCadenceAction} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <Field label="Timezone (IANA)">
                  <Input name="timezone" defaultValue={prefs.timezone} />
                </Field>
                <Field label="Default publish hour (0–23)">
                  <Input type="number" name="default_publish_hour" min={0} max={23} defaultValue={prefs.default_publish_hour} />
                </Field>
                <Field label="Target posts per week">
                  <Input type="number" name="target_posts_per_week" min={0} max={14} defaultValue={prefs.target_posts_per_week} />
                </Field>
                <Field label="Max drafts per day" hint="0 pauses drafting">
                  <Input type="number" name="max_drafts_per_day" min={0} max={10} defaultValue={prefs.max_drafts_per_day} />
                </Field>
                <Field label="Max pending drafts" hint="Stop drafting when your queue is this full">
                  <Input type="number" name="max_pending_drafts" min={0} max={50} defaultValue={prefs.max_pending_drafts} />
                </Field>
                <Field label="Ignore items older than (days)">
                  <Input type="number" name="topic_max_age_days" min={1} max={90} defaultValue={prefs.topic_max_age_days} />
                </Field>
              </div>
              <label className="flex items-start gap-2.5 rounded-lg border border-line bg-stone-50 p-3 text-xs text-ink-soft">
                <input type="checkbox" name="require_human_approval" defaultChecked={prefs.require_human_approval} className="mt-0.5" />
                <span>
                  <span className="font-medium text-ink">Require manual approval before scheduling</span>
                  <span className="mt-0.5 block">
                    Uncheck for full autopilot: drafts that pass <strong>every</strong> QA gate (fact-check, style, no fabricated claims) are automatically approved and scheduled for the next optimal weekday slot. Drafts that fail QA are still held back.
                  </span>
                </span>
              </label>
              <SubmitButton variant="primary">Save cadence</SubmitButton>
            </ActionForm>
          </CardBody>
        </Card>
      </div>
    </>
  );
}
