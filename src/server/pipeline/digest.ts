import "server-only";
import { env } from "@/lib/env";
import { startOfDayInTz } from "@/lib/dates";
import { loadPreferences, type PipelineCtx } from "./context";

/**
 * Stage 6 — Draft delivery summary. The drafts already live in the dashboard;
 * this produces a compact digest n8n can forward (email/Telegram/Slack) so you
 * know when something is waiting. Contains no secrets and publishes nothing.
 */
export async function buildDigest(ctx: PipelineCtx) {
  const prefs = await loadPreferences(ctx);
  const since = startOfDayInTz(new Date(), prefs.timezone).toISOString();
  const [{ data: drafts }, { count: discovered }, { count: shortlisted }, { data: attention }, { data: runs }] = await Promise.all([
    ctx.db
      .from("drafts")
      .select("id, title, quality_score, status, created_at")
      .eq("user_id", ctx.userId)
      .eq("status", "pending_review")
      .order("quality_score", { ascending: false })
      .limit(10),
    ctx.db.from("topics").select("id", { count: "exact", head: true }).eq("user_id", ctx.userId).gte("discovered_at", since),
    ctx.db.from("topics").select("id", { count: "exact", head: true }).eq("user_id", ctx.userId).gte("discovered_at", since).in("status", ["shortlisted", "dossier_ready", "drafted"]),
    ctx.db.from("publishing_schedule").select("id, draft_id, last_error").eq("user_id", ctx.userId).eq("status", "needs_attention"),
    ctx.db.from("research_runs").select("kind, status, errors").eq("user_id", ctx.userId).gte("started_at", since),
  ]);

  const base = env.appUrl().replace(/\/$/, "");
  const pending = (drafts ?? []).map((d) => ({ id: d.id, title: d.title, score: d.quality_score, url: `${base}/editorial/${d.id}` }));
  const failedRuns = (runs ?? []).filter((r) => r.status === "failed" || r.status === "partial").length;

  const lines = [
    `Research today: ${discovered ?? 0} topics discovered, ${shortlisted ?? 0} worth a closer look.`,
    pending.length
      ? `${pending.length} draft(s) awaiting your review:\n${pending.map((p) => `• ${p.title} (quality ${p.score ?? "—"}) — ${p.url}`).join("\n")}`
      : "No drafts awaiting review. Nothing met the bar today — that's by design.",
    (attention ?? []).length ? `⚠ ${(attention ?? []).length} scheduled post(s) need attention: ${base}/calendar` : "",
    failedRuns ? `${failedRuns} pipeline run(s) reported errors today: ${base}/` : "",
  ].filter(Boolean);

  return {
    shouldNotify: pending.length > 0 || (attention ?? []).length > 0,
    pendingDrafts: pending,
    needsAttention: (attention ?? []).length,
    discoveredToday: discovered ?? 0,
    text: lines.join("\n\n"),
  };
}
