"use server";

import { redirect } from "next/navigation";
import { userPipelineCtx } from "@/lib/auth";
import type { PostFormat } from "@/lib/types";
import { act, str, type ActionResult } from "@/server/action-util";
import { buildDossier } from "@/server/pipeline/dossier";
import { generateDraft } from "@/server/pipeline/generate";

const FORMATS = new Set(["technical_insight", "research_breakdown", "project_update", "commentary"]);

export async function setTopicStatusAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return act(async () => {
    const ctx = await userPipelineCtx();
    const id = str(fd, "topicId");
    const op = str(fd, "op");
    const reason = str(fd, "reason");
    if (op === "save") {
      await ctx.db.from("topics").update({ status: "saved" }).eq("id", id).eq("user_id", ctx.userId);
      await ctx.db.from("feedback_events").insert({ user_id: ctx.userId, kind: "topic_saved", topic_id: id });
      return "Saved.";
    }
    if (op === "reject") {
      await ctx.db.from("topics").update({ status: "rejected" }).eq("id", id).eq("user_id", ctx.userId);
      await ctx.db.from("feedback_events").insert({ user_id: ctx.userId, kind: "topic_rejected", topic_id: id, reason: reason || null });
      return "Rejected.";
    }
    if (op === "restore") {
      await ctx.db.from("topics").update({ status: "scored" }).eq("id", id).eq("user_id", ctx.userId);
      return "Restored.";
    }
    throw new Error("Unknown operation");
  }, ["/research", "/"]);
}

export async function updateTopicNotesAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return act(async () => {
    const ctx = await userPipelineCtx();
    const notes = str(fd, "notes").slice(0, 4000);
    await ctx.db.from("topics").update({ user_notes: notes }).eq("id", str(fd, "topicId")).eq("user_id", ctx.userId);
    return "Notes saved. The writer may reference these as your personal context for this topic.";
  }, ["/research"]);
}

export async function buildDossierAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return act(async () => {
    const r = await buildDossier(await userPipelineCtx(), str(fd, "topicId"));
    return `Dossier ${r.status === "ready" ? "ready" : "built with insufficient evidence"} — research quality ${r.researchQuality}/100, topic score ${Math.round(r.total)}${r.eligible ? " (eligible)" : ""}.`;
  }, ["/research"]);
}

export async function generateFromTopicAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const result = await act(async () => {
    const ctx = await userPipelineCtx();
    const topicId = str(fd, "topicId");
    const topicNote = str(fd, "topicNote").slice(0, 4000);
    if (topicNote) {
      const { error } = await ctx.db.from("topics").update({ user_notes: topicNote }).eq("id", topicId).eq("user_id", ctx.userId);
      if (error) throw new Error(error.message);
    }
    const format = str(fd, "format");
    const r = await generateDraft(ctx, topicId, {
      manual: true,
      format: FORMATS.has(format) ? (format as PostFormat) : undefined,
      instruction: str(fd, "instruction") || undefined,
    });
    return r.draftId;
  }, ["/research", "/editorial", "/"]);
  if (result.ok) redirect(`/editorial/${result.message}`);
  return result;
}
