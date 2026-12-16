"use server";

import { z } from "zod";
import { userPipelineCtx } from "@/lib/auth";
import { getLinkedInConfig } from "@/lib/env";
import { errorMessage } from "@/lib/http";
import { act, str, type ActionResult } from "@/server/action-util";
import { loadStyle } from "@/server/pipeline/context";
import { createComment, parseLinkedInPostUrn } from "@/server/services/publishing/linkedin-client";
import { getValidAccessToken } from "@/server/services/publishing/tokens";
import { blockingFindings, runRuleChecks } from "@/server/services/verification/rules";
import { sanitizePostBody } from "@/server/services/writing/prompts";

const commentDraftSchema = z.object({
  options: z
    .array(
      z.object({
        angle: z.string().max(80).default("Perspective"),
        text: z.string().min(40).max(700),
      }),
    )
    .min(1)
    .max(3),
});

export interface DraftCommentsState {
  ok: boolean;
  message: string;
  postUrl: string;
  postUrn: string | null;
  options: { id: string; angle: string; text: string }[];
}

/**
 * Generates 2 thoughtful, human-reviewed comment drafts grounded ONLY in the
 * pasted LinkedIn post text and the user's personal context (no scraping).
 */
export async function draftCommentOptionsAction(
  _: DraftCommentsState | null,
  fd: FormData,
): Promise<DraftCommentsState> {
  const postUrl = str(fd, "postUrl");
  const postText = str(fd, "postText");
  const angleNote = str(fd, "angleNote");
  const postUrn = parseLinkedInPostUrn(postUrl);

  try {
    if (!postText || postText.length < 30) {
      return {
        ok: false,
        message: "Paste the author's post text (at least 30 characters) so comments respond to a specific point.",
        postUrl,
        postUrn,
        options: [],
      };
    }

    const ctx = await userPipelineCtx();
    const style = await loadStyle(ctx);

    const system = `You draft LinkedIn comments for a sharp tech practitioner replying to another creator's post.

VOICE
${style.voice_description}
AUTHOR CONTEXT (only personal facts you may reference — do NOT invent hands-on experience)
${style.personal_context.trim() || "(none — express opinion or analysis only, do not claim built/tested/deployed experience)"}

RULES FOR EVERY COMMENT OPTION (STRICT)
1. Maximum 600 characters. Plain spoken English.
2. Three-beat structure:
   - Reference one concrete point or claim from the pasted post.
   - Add one substantive insight, trade-off, or respectful counterpoint.
   - Close with one short, genuine peer question that invites a reply.
3. Zero generic praise ("Great post!", "Thanks for sharing!"), zero URLs, zero hashtags, and zero em/en dashes.
4. Vary the angle between the 2 options (e.g., Option 1: supporting technical nuance; Option 2: constructive counterpoint or trade-off question).

Return JSON: {"options":[{"angle":"short 2-3 word label","text":"comment <= 600 chars"}]}`;

    const user = `POST AUTHOR TEXT
"""
${postText.slice(0, 4000)}
"""
${angleNote ? `\nUSER'S ANGLE NOTE\n${angleNote}` : ""}`;

    const { data } = await ctx.llm().completeJson(
      {
        system,
        messages: [{ role: "user", content: user }],
        temperature: 0.6,
        maxTokens: 1200,
        purpose: "writer",
      },
      commentDraftSchema,
    );

    const safeOptions: { id: string; angle: string; text: string }[] = [];
    for (let i = 0; i < data.options.length; i++) {
      const cleaned = sanitizePostBody(data.options[i].text).slice(0, 600);
      const findings = runRuleChecks(cleaned, {
        style: { ...style, max_length: 600 },
        allowedUrls: [],
        authorContext: style.personal_context,
      });
      const blocks = blockingFindings(findings);
      if (blocks.length > 0) continue;
      safeOptions.push({ id: `opt-${i + 1}`, angle: data.options[i].angle, text: cleaned });
      if (safeOptions.length >= 2) break;
    }

    if (!safeOptions.length) {
      return {
        ok: false,
        message: "Drafted comments were blocked by anti-fabrication or safety rules (try pasting more post context or adding an angle note).",
        postUrl,
        postUrn,
        options: [],
      };
    }

    return {
      ok: true,
      message: postUrn
        ? `Generated ${safeOptions.length} comment option(s). Edit if you like, then Copy or Post as me.`
        : `Generated ${safeOptions.length} option(s). Note: could not extract an activity/ugcPost URN from that URL, so use Copy to paste manually.`,
      postUrl,
      postUrn,
      options: safeOptions,
    };
  } catch (e) {
    return {
      ok: false,
      message: errorMessage(e),
      postUrl,
      postUrn,
      options: [],
    };
  }
}

/**
 * Human-approved comment submission via official LinkedIn REST API.
 * Never posts automatically — runs only when the user clicks "Post as me".
 */
export async function postCommentAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return act(async () => {
    const postUrl = str(fd, "postUrl");
    const commentText = str(fd, "commentText");
    if (!commentText || commentText.length < 10) throw new Error("Comment is too short.");
    if (commentText.length > 1250) throw new Error("Keep comments under 1,250 characters.");

    const postUrn = parseLinkedInPostUrn(postUrl);
    if (!postUrn) {
      throw new Error("Could not extract a LinkedIn post URN (urn:li:activity/ugcPost/share) from that URL — use Copy instead.");
    }

    const ctx = await userPipelineCtx();
    const style = await loadStyle(ctx);
    const findings = runRuleChecks(commentText, {
      style: { ...style, max_length: 1250 },
      allowedUrls: [],
      authorContext: style.personal_context,
    });
    const blocks = blockingFindings(findings);
    if (blocks.length > 0) {
      throw new Error(`Comment blocked: ${blocks.map((b) => b.message).join(" ")}`);
    }

    const access = await getValidAccessToken(ctx.userId);
    if (!access.ok) throw new Error(access.reason);
    if (access.scopes.length && !access.scopes.includes("w_member_social")) {
      throw new Error("Connected LinkedIn account lacks w_member_social scope — use Copy instead.");
    }

    const res = await createComment({
      accessToken: access.accessToken,
      apiVersion: getLinkedInConfig().apiVersion,
      actorUrn: access.memberUrn,
      postUrn,
      text: commentText,
    });

    if (!res.ok) {
      if (res.status === 403 || res.status === 422) {
        throw new Error("LinkedIn didn't allow posting this comment via API — use Copy and paste it on the post");
      }
      throw new Error(res.reason);
    }

    return "Comment posted on LinkedIn as you.";
  });
}
