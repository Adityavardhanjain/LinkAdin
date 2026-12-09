"use server";

import { z } from "zod";
import { userPipelineCtx } from "@/lib/auth";
import { parseBulkPastPosts } from "@/lib/sample-import";
import type { LearnedRule, StyleProfile, SuggestedAvoidPhrase } from "@/lib/types";
import { act, list, num, str, type ActionResult } from "@/server/action-util";
import { loadStyle } from "@/server/pipeline/context";

const FORMATS = ["technical_insight", "research_breakdown", "project_update", "commentary"];

export async function updateStyleAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return act(async () => {
    const ctx = await userPipelineCtx();
    const emoji = str(fd, "emoji_policy");
    const update: Partial<StyleProfile> = {
      voice_description: str(fd, "voice_description").slice(0, 3000),
      tone_traits: list(fd, "tone_traits").slice(0, 20),
      guidelines: str(fd, "guidelines").split("\n").map((s) => s.trim()).filter(Boolean).slice(0, 30),
      avoid_phrases: [...new Set(list(fd, "avoid_phrases").map((s) => s.toLowerCase()))].slice(0, 200),
      avoid_patterns: str(fd, "avoid_patterns").split("\n").map((s) => s.trim()).filter(Boolean).slice(0, 30),
      preferred_formats: fd.getAll("preferred_formats").map(String).filter((f) => FORMATS.includes(f)) as StyleProfile["preferred_formats"],
      personal_context: str(fd, "personal_context").slice(0, 5000),
      max_length: Math.min(3000, Math.max(300, num(fd, "max_length", 900))),
      emoji_policy: (["none", "none_or_one", "sparing"].includes(emoji) ? emoji : "none_or_one") as StyleProfile["emoji_policy"],
    };
    const { error } = await ctx.db.from("style_profiles").update(update).eq("user_id", ctx.userId);
    if (error) throw new Error(error.message);
    return "Writing profile saved.";
  }, ["/profile"]);
}

export async function addSampleAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return act(async () => {
    const ctx = await userPipelineCtx();
    const raw = String(fd.get("content") ?? "");
    // Allow pasting several posts separated by a line containing only "---".
    const parts = raw.split(/^\s*-{3,}\s*$/m).map((s) => s.trim()).filter((s) => s.length >= 20);
    if (!parts.length) throw new Error("Paste at least one sample of 20+ characters.");
    const kind = str(fd, "kind") || "linkedin_post";
    const pillar = str(fd, "pillar_id") || null;
    const { error } = await ctx.db.from("writing_samples").insert(
      parts.slice(0, 50).map((content, i) => ({
        user_id: ctx.userId,
        title: parts.length > 1 ? `${str(fd, "title") || "Sample"} (${i + 1})` : str(fd, "title"),
        content: content.slice(0, 20000),
        kind: ["linkedin_post", "article", "note"].includes(kind) ? kind : "linkedin_post",
        pillar_id: pillar,
      })),
    );
    if (error) throw new Error(error.message);
    return `Added ${parts.length} sample${parts.length > 1 ? "s" : ""}.`;
  }, ["/profile"]);
}

export async function bulkImportSamplesAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return act(async () => {
    const ctx = await userPipelineCtx();
    const raw = String(fd.get("content") ?? "");
    const parsed = parseBulkPastPosts(raw, 40);
    if (!parsed.length) {
      throw new Error("No posts of 40+ characters found. Separate multiple posts with --- on its own line (or two blank lines).");
    }
    const pillar = str(fd, "pillar_id") || null;
    const { data: existing } = await ctx.db
      .from("writing_samples")
      .select("content")
      .eq("user_id", ctx.userId)
      .limit(500);
    const existingKeys = new Set(
      ((existing ?? []) as { content: string }[]).map((s) => s.content.replace(/\s+/g, " ").trim().toLowerCase()),
    );
    const fresh = parsed.filter((p) => !existingKeys.has(p.content.replace(/\s+/g, " ").trim().toLowerCase()));
    if (!fresh.length) {
      return `All ${parsed.length} pasted post${parsed.length === 1 ? "" : "s"} already exist in your writing samples.`;
    }
    const { error } = await ctx.db.from("writing_samples").insert(
      fresh.map((p) => ({
        user_id: ctx.userId,
        title: p.title,
        content: p.content,
        kind: "linkedin_post" as const,
        pillar_id: pillar,
        use_as_reference: true,
      })),
    );
    if (error) throw new Error(error.message);
    const skipped = parsed.length - fresh.length;
    return `Imported ${fresh.length} past post${fresh.length === 1 ? "" : "s"}${skipped > 0 ? ` (${skipped} duplicate${skipped === 1 ? "" : "s"} skipped)` : ""}.`;
  }, ["/profile", "/editorial"]);
}

export async function sampleOpAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return act(async () => {
    const ctx = await userPipelineCtx();
    const id = str(fd, "sampleId");
    const op = str(fd, "op");
    if (op === "delete") await ctx.db.from("writing_samples").delete().eq("id", id).eq("user_id", ctx.userId);
    else if (op === "toggle") await ctx.db.from("writing_samples").update({ use_as_reference: str(fd, "value") === "true" }).eq("id", id).eq("user_id", ctx.userId);
  }, ["/profile"]);
}

const pillarSchema = z.object({
  name: z.string().min(2).max(80),
  description: z.string().max(600),
  keywords: z.array(z.string().min(1).max(60)).max(80),
  default_hashtags: z.array(z.string().regex(/^[A-Za-z][A-Za-z0-9]{1,49}$/, "Hashtags: letters/digits only")).max(8),
  priority: z.number().int().min(0).max(100),
  target_share: z.number().min(0).max(1),
  active: z.boolean(),
});

export async function savePillarAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return act(async () => {
    const ctx = await userPipelineCtx();
    const parsed = pillarSchema.safeParse({
      name: str(fd, "name"),
      description: str(fd, "description"),
      keywords: list(fd, "keywords").map((k) => k.toLowerCase()),
      default_hashtags: list(fd, "default_hashtags").map((h) => h.replace(/^#/, "")),
      priority: Math.round(num(fd, "priority", 50)),
      target_share: num(fd, "target_share_pct", 20) / 100,
      active: str(fd, "active") === "on",
    });
    if (!parsed.success) throw new Error(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
    const id = str(fd, "pillarId");
    if (id) {
      const { error } = await ctx.db.from("content_pillars").update(parsed.data).eq("id", id).eq("user_id", ctx.userId);
      if (error) throw new Error(error.message);
      return "Pillar saved.";
    }
    const slug = parsed.data.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || `pillar-${Date.now()}`;
    const { count } = await ctx.db.from("content_pillars").select("id", { count: "exact", head: true }).eq("user_id", ctx.userId);
    const { error } = await ctx.db.from("content_pillars").insert({ ...parsed.data, slug, user_id: ctx.userId, sort_order: count ?? 0 });
    if (error) throw new Error(error.message);
    return "Pillar added.";
  }, ["/profile"]);
}

export async function deletePillarAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return act(async () => {
    const ctx = await userPipelineCtx();
    await ctx.db.from("content_pillars").delete().eq("id", str(fd, "pillarId")).eq("user_id", ctx.userId);
    return "Pillar removed.";
  }, ["/profile"]);
}

export async function learnedRuleAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return act(async () => {
    const ctx = await userPipelineCtx();
    const style = await loadStyle(ctx);
    const idx = Number(str(fd, "index"));
    const op = str(fd, "op");
    let rules: LearnedRule[] = [...style.learned_rules];
    if (op === "add") {
      const rule = str(fd, "rule");
      if (rule.length < 5) throw new Error("Rule is too short.");
      rules.unshift({ rule: rule.slice(0, 300), evidence_count: 1, created_at: new Date().toISOString(), active: true });
    } else if (!rules[idx]) {
      throw new Error("Rule not found");
    } else if (op === "toggle") {
      rules[idx] = { ...rules[idx], active: !rules[idx].active };
    } else if (op === "delete") {
      rules = rules.filter((_, i) => i !== idx);
    }
    await ctx.db.from("style_profiles").update({ learned_rules: rules }).eq("user_id", ctx.userId);
  }, ["/profile"]);
}

export async function avoidSuggestionAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return act(async () => {
    const ctx = await userPipelineCtx();
    const style = await loadStyle(ctx);
    const phrase = str(fd, "phrase");
    const remaining: SuggestedAvoidPhrase[] = style.suggested_avoid_phrases.filter((s) => s.phrase !== phrase);
    const update: Partial<StyleProfile> = { suggested_avoid_phrases: remaining };
    if (str(fd, "op") === "accept") update.avoid_phrases = [...new Set([...style.avoid_phrases, phrase])];
    await ctx.db.from("style_profiles").update(update).eq("user_id", ctx.userId);
  }, ["/profile"]);
}
