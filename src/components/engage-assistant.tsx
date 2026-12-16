"use client";

import { useActionState, useState } from "react";
import { draftCommentOptionsAction, postCommentAction, type DraftCommentsState } from "@/app/actions/engage";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Badge, Button, Card, CardBody, CardHeader, Field, Input, Notice, Textarea } from "@/components/ui";

const INITIAL: DraftCommentsState = {
  ok: false,
  message: "",
  postUrl: "",
  postUrn: null,
  options: [],
};

function OptionCard({
  option,
  postUrl,
  hasUrn,
  canPostApi,
}: {
  option: { id: string; angle: string; text: string };
  postUrl: string;
  hasUrn: boolean;
  canPostApi: boolean;
}) {
  const [text, setText] = useState(option.text);
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  return (
    <Card>
      <CardHeader
        title={option.angle}
        subtitle={`${text.length} / 600 chars recommended`}
        action={<Badge tone={text.length <= 600 ? "good" : "warn"}>{text.length} chars</Badge>}
      />
      <CardBody className="space-y-3">
        <Textarea
          rows={5}
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="text-sm leading-relaxed"
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={handleCopy}>
            {copied ? "Copied" : "Copy"}
          </Button>
          <ActionForm
            action={postCommentAction}
            hidden={{ postUrl, commentText: text }}
            className="flex flex-wrap items-center gap-2"
          >
            <SubmitButton
              size="sm"
              variant="primary"
              disabled={!hasUrn || !canPostApi}
              pendingText="Posting comment…"
            >
              Post as me
            </SubmitButton>
          </ActionForm>
          {(!hasUrn || !canPostApi) && (
            <span className="text-xs text-ink-faint">
              {!canPostApi ? "Connect LinkedIn in Settings for API posting, or Copy." : "URL lacks post URN — use Copy."}
            </span>
          )}
        </div>
      </CardBody>
    </Card>
  );
}

export function EngageAssistant({ canPostApi }: { canPostApi: boolean }) {
  const [state, formAction, pending] = useActionState(draftCommentOptionsAction, INITIAL);

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader
          title="Draft a thoughtful comment"
          subtitle="Paste a post you want to engage with. Nothing is posted automatically until you review, edit, and click Post as me."
        />
        <CardBody>
          <form action={formAction} className="space-y-4">
            <Field label="LinkedIn post URL" hint="Paste the share URL from LinkedIn (used to extract the post URN — we never scrape LinkedIn)">
              <Input
                name="postUrl"
                placeholder="https://www.linkedin.com/posts/username_topic-activity-7538820324109291521-xxxx"
                defaultValue={state.postUrl}
                required
              />
            </Field>
            <Field label="Pasted post text" hint="Copy the text from the LinkedIn post so the assistant responds to their specific point">
              <Textarea
                name="postText"
                rows={6}
                placeholder="Paste the post text here..."
                required
              />
            </Field>
            <Field label="Your quick take or angle (optional)" hint="E.g. 'I disagree on cold starts — batching hides tail latency'">
              <Input
                name="angleNote"
                placeholder="Optional angle to steer the reply"
              />
            </Field>
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" variant="primary" disabled={pending}>
                {pending ? "Drafting options…" : "Draft 2 comment options"}
              </Button>
              {state.message && (
                <p className={`text-xs ${state.ok ? "text-ink-soft" : "text-bad"}`}>{state.message}</p>
              )}
            </div>
          </form>
        </CardBody>
      </Card>

      {state.options.length > 0 && (
        <div className="space-y-4">
          <Notice tone="neutral" title="Review before sending">
            Every option checks your personal context and avoids generic praise or fabricated experience. Tweak the wording so it sounds unmistakably like you, then click <strong>Post as me</strong> or <strong>Copy</strong>.
          </Notice>
          <div className="grid gap-4 lg:grid-cols-2">
            {state.options.map((opt) => (
              <OptionCard
                key={`${state.postUrl}-${opt.id}-${opt.text.slice(0, 24)}`}
                option={opt}
                postUrl={state.postUrl}
                hasUrn={Boolean(state.postUrn)}
                canPostApi={canPostApi}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
