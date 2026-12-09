"use client";

import { useMemo, useState } from "react";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Badge, Button, cn, Textarea } from "@/components/ui";
import { saveDraftAction } from "@/app/actions/drafts";

const LIMIT = 3000;

/** Plain-text editor (LinkedIn renders no Markdown) with a LinkedIn-style preview. */
export function DraftEditor({
  draftId,
  content,
  hashtags,
  mentionNames,
  imageUrl,
  imageAlt,
  editable,
  maxLength,
}: {
  draftId: string;
  content: string;
  hashtags: string[];
  mentionNames: string[];
  imageUrl?: string | null;
  imageAlt?: string | null;
  editable: boolean;
  maxLength: number;
}) {
  const [text, setText] = useState(content);
  const [mode, setMode] = useState<"edit" | "preview">(editable ? "edit" : "preview");
  const final = useMemo(() => (hashtags.length ? `${text.trim()}\n\n${hashtags.map((h) => `#${h}`).join(" ")}` : text.trim()), [text, hashtags]);
  const body = text.split(/\n\s*Sources?:/)[0];
  const dirty = text.trim() !== content.trim();
  const over = final.length > LIMIT;

  return (
    <ActionForm action={saveDraftAction} hidden={{ draftId }}>
      <div className="flex items-center justify-between border-b border-line px-5 py-3">
        <div className="flex gap-1 rounded-lg bg-stone-100 p-0.5 text-xs">
          {(["edit", "preview"] as const).map((m) => (
            <button
              key={m}
              type="button"
              disabled={m === "edit" && !editable}
              onClick={() => setMode(m)}
              className={cn("rounded-md px-2.5 py-1 capitalize disabled:opacity-40", mode === m ? "bg-surface font-medium text-ink shadow-sm" : "text-ink-soft")}
            >
              {m}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3 text-xs">
          <span className={cn("tabular-nums", body.length > maxLength ? "text-warn" : "text-ink-faint")} title="Body length vs. your style target">
            body {body.trim().length}/{maxLength}
          </span>
          <span className={cn("tabular-nums", over ? "font-medium text-bad" : "text-ink-faint")} title="Final post incl. hashtags vs. LinkedIn's 3,000 limit">
            total {final.length}/{LIMIT}
          </span>
        </div>
      </div>

      {mode === "edit" ? (
        <Textarea
          name="content"
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={Math.min(30, Math.max(14, text.split("\n").length + 3))}
          className="rounded-none border-0 px-5 py-4 font-sans text-[15px] leading-[1.65] focus:ring-0"
          spellCheck
        />
      ) : (
        <>
          <input type="hidden" name="content" value={text} />
          <div className="px-5 py-5">
            <div className="mx-auto max-w-[555px] rounded-lg border border-line bg-white p-4 shadow-sm">
              <div className="mb-3 flex items-center gap-2">
                <div className="h-10 w-10 rounded-full bg-stone-200" />
                <div>
                  <p className="text-sm font-semibold text-ink">You</p>
                  <p className="text-[11px] text-ink-faint">Preview · Public</p>
                </div>
              </div>
              <PreviewText text={final} mentions={mentionNames} />
              <div className="mt-3 overflow-hidden rounded-md border border-line bg-stone-50">
                {/* eslint-disable-next-line @next/next/no-img-element -- custom image or bespoke 1080x1350 4:5 infographic */}
                <img src={imageUrl || `/api/og/draft/${draftId}`} alt={imageAlt ?? "Post infographic"} className="max-h-[480px] w-full object-contain" />
              </div>
            </div>
          </div>
        </>
      )}

      {editable && (
        <div className="flex items-center justify-between gap-3 border-t border-line px-5 py-3">
          <p className="text-[11px] text-ink-faint">
            Plain text only. Source links are kept at the end. Editing an approved draft moves it back to review.
          </p>
          <div className="flex gap-2">
            {dirty && (
              <Button type="button" size="sm" variant="ghost" onClick={() => setText(content)}>
                Discard
              </Button>
            )}
            <SubmitButton size="sm" variant={dirty ? "primary" : "secondary"} disabled={!dirty || over} pendingText="Saving…">
              Save edits
            </SubmitButton>
          </div>
        </div>
      )}
      {mentionNames.length > 0 && (
        <p className="px-5 pb-3 text-[11px] text-ink-faint">
          Linked mentions on publish: {mentionNames.map((n) => <Badge key={n} tone="accent" className="mr-1">{n}</Badge>)} (first occurrence of each name in the text becomes a real LinkedIn mention).
        </p>
      )}
    </ActionForm>
  );
}

function PreviewText({ text, mentions }: { text: string; mentions: string[] }) {
  // Highlight hashtags, mention names and URLs like LinkedIn would render them.
  const names = mentions.map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const pattern = new RegExp(`(https?:\\/\\/\\S+|#[A-Za-z][A-Za-z0-9]*${names.length ? `|${names.join("|")}` : ""})`, "g");
  const seen = new Set<string>();
  const parts = text.split(pattern);
  return (
    <p className="prose-post text-[14px] text-[#191919]">
      {parts.map((part, i) => {
        if (/^https?:\/\//.test(part) || /^#[A-Za-z]/.test(part)) return <span key={i} className="font-medium text-[#0a66c2]">{part}</span>;
        if (mentions.includes(part) && !seen.has(part)) {
          seen.add(part);
          return <span key={i} className="font-semibold text-[#0a66c2]">{part}</span>;
        }
        return <span key={i}>{part}</span>;
      })}
    </p>
  );
}
