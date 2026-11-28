import "server-only";
import type { Db } from "@/lib/supabase/server";
import type { ContentPillar, ResearchRun, StyleProfile, UserPreferences } from "@/lib/types";
import { errorMessage } from "@/lib/http";
import type { LlmClient } from "@/server/llm/types";

export interface PipelineCtx {
  db: Db;
  userId: string;
  trigger: "manual" | "automation";
  /** Lazily resolved; services that need AI call ctx.llm() and get a ConfigError if unset. */
  llm: () => LlmClient;
}

export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

/** Throws a readable error for Supabase failures. */
// Rows are untyped at the client level (schema types live in lib/types.ts); callers cast.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function must<T = any>(res: { data: unknown; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  if (res.data === null || res.data === undefined) throw new Error(`${what}: no data returned`);
  return res.data as T;
}

/** Like must(), but allows an empty result (maybeSingle). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function maybe<T = any>(res: { data: unknown; error: { message: string } | null }, what: string): T | null {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return (res.data ?? null) as T | null;
}

export async function loadPreferences(ctx: PipelineCtx): Promise<UserPreferences> {
  const res = await ctx.db.from("user_preferences").select("*").eq("user_id", ctx.userId).maybeSingle();
  const prefs = maybe(res, "Load preferences");
  if (!prefs) throw new Error("User preferences missing — open the dashboard once to bootstrap your profile.");
  return prefs as UserPreferences;
}

export async function loadPillars(ctx: PipelineCtx, activeOnly = true): Promise<ContentPillar[]> {
  let q = ctx.db.from("content_pillars").select("*").eq("user_id", ctx.userId).order("sort_order");
  if (activeOnly) q = q.eq("active", true);
  return must(await q, "Load pillars") as ContentPillar[];
}

export async function loadStyle(ctx: PipelineCtx): Promise<StyleProfile> {
  const res = await ctx.db.from("style_profiles").select("*").eq("user_id", ctx.userId).maybeSingle();
  const style = maybe(res, "Load style profile");
  if (!style) throw new Error("Style profile missing — open the dashboard once to bootstrap your profile.");
  return style as StyleProfile;
}

export class RunLogger {
  private errors: string[] = [];
  constructor(
    private ctx: PipelineCtx,
    public readonly id: string,
  ) {}

  static async start(ctx: PipelineCtx, kind: ResearchRun["kind"]): Promise<RunLogger> {
    const res = await ctx.db
      .from("research_runs")
      .insert({ user_id: ctx.userId, kind, trigger: ctx.trigger, status: "running" })
      .select("id")
      .single();
    return new RunLogger(ctx, must(res, "Start run").id as string);
  }

  error(e: unknown, context?: string) {
    const msg = `${context ? context + ": " : ""}${errorMessage(e)}`.slice(0, 1000);
    this.errors.push(msg);
    console.error(`[run ${this.id}] ${msg}`);
  }

  get errorCount() {
    return this.errors.length;
  }

  async finish(stats: Record<string, unknown>, opts: { failed?: boolean } = {}) {
    const status = opts.failed ? "failed" : this.errors.length ? "partial" : "succeeded";
    await this.ctx.db
      .from("research_runs")
      .update({ status, stats, errors: this.errors.slice(0, 50), finished_at: new Date().toISOString() })
      .eq("id", this.id);
    return { runId: this.id, status, stats, errors: this.errors };
  }
}
