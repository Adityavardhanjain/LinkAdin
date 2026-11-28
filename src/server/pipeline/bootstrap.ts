import "server-only";
import type { Db } from "@/lib/supabase/server";
import { DEFAULT_PILLARS, DEFAULT_SOURCES, DEFAULT_STYLE, DEFAULT_WEIGHTS } from "@/server/defaults";

/**
 * Idempotently seeds a user's profile on first use. Never overwrites existing
 * rows, so edits made in the dashboard are always preserved.
 */
export async function ensureUserBootstrap(db: Db, userId: string): Promise<void> {
  const { data: prefs, error } = await db.from("user_preferences").select("user_id").eq("user_id", userId).maybeSingle();
  if (error) throw new Error(`Bootstrap check failed: ${error.message}`);
  if (prefs) return;

  const ins = await db
    .from("user_preferences")
    .upsert({ user_id: userId, scoring_weights: DEFAULT_WEIGHTS }, { onConflict: "user_id", ignoreDuplicates: true });
  if (ins.error) throw new Error(`Bootstrap preferences failed: ${ins.error.message}`);

  await db.from("style_profiles").upsert({ user_id: userId, ...DEFAULT_STYLE }, { onConflict: "user_id", ignoreDuplicates: true });

  const { count } = await db.from("content_pillars").select("id", { count: "exact", head: true }).eq("user_id", userId);
  if (!count) {
    await db.from("content_pillars").insert(
      DEFAULT_PILLARS.map((p, i) => ({ ...p, user_id: userId, sort_order: i })),
    );
  }

  const { count: srcCount } = await db.from("research_sources").select("id", { count: "exact", head: true }).eq("user_id", userId);
  if (!srcCount) {
    const { data: pillars } = await db.from("content_pillars").select("id, slug").eq("user_id", userId);
    const bySlug = new Map((pillars ?? []).map((p) => [p.slug as string, p.id as string]));
    await db.from("research_sources").insert(
      DEFAULT_SOURCES.map((s) => ({
        user_id: userId,
        name: s.name,
        connector: s.connector,
        config: s.config,
        pillar_id: s.pillar ? bySlug.get(s.pillar) ?? null : null,
        credibility: s.credibility,
        max_items_per_run: s.max_items_per_run ?? 15,
        enabled: s.enabled ?? true,
      })),
    );
  }
}
