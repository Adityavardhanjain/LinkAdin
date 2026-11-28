"use server";

import { userPipelineCtx } from "@/lib/auth";
import { act, num, str, type ActionResult } from "@/server/action-util";
import { runCollection } from "@/server/pipeline/collect";
import { getConnector, listConnectors } from "@/server/services/research/connectors";

export async function addSourceAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return act(async () => {
    const ctx = await userPipelineCtx();
    const connectorId = str(fd, "connector");
    const connector = getConnector(connectorId);
    if (!connector) throw new Error("Unknown connector type.");

    // Build config from the connector's declared fields.
    const config: Record<string, unknown> = {};
    for (const f of listConnectors().find((c) => c.id === connectorId)!.fields) {
      const raw = str(fd, `cfg_${f.key}`);
      if (!raw) continue;
      if (f.type === "number") config[f.key] = Number(raw);
      else if (f.type === "boolean") config[f.key] = raw === "on" || raw === "true";
      else if (f.key === "includeKeywords") config[f.key] = raw.split(",").map((s) => s.trim()).filter(Boolean);
      else config[f.key] = raw;
    }
    const parsed = connector.configSchema.safeParse(config);
    if (!parsed.success) throw new Error(`Invalid configuration: ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`);

    const name = str(fd, "name");
    if (name.length < 2) throw new Error("Give the source a name.");
    const credibility = str(fd, "credibility");
    const { data, error } = await ctx.db
      .from("research_sources")
      .insert({
        user_id: ctx.userId,
        name,
        connector: connectorId,
        config: parsed.data as Record<string, unknown>,
        pillar_id: str(fd, "pillar_id") || null,
        credibility: ["primary", "reputable", "community"].includes(credibility) ? credibility : connector.defaultCredibility,
        max_items_per_run: Math.min(100, Math.max(1, Math.round(num(fd, "max_items_per_run", 15)))),
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message.includes("duplicate") ? "A source with that name already exists." : error.message);

    // Validate immediately by fetching once.
    if (str(fd, "test") === "on") {
      const r = await runCollection(ctx, { sourceIds: [data.id] });
      const s = r.stats as { inserted: number; sourcesFailed: number };
      if (s.sourcesFailed) return `Source added, but the first fetch failed: ${r.errors[0] ?? "see source status"}.`;
      return `Source added and fetched: ${s.inserted} new topics.`;
    }
    return "Source added.";
  }, ["/sources", "/research"]);
}

export async function sourceOpAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return act(async () => {
    const ctx = await userPipelineCtx();
    const id = str(fd, "sourceId");
    const op = str(fd, "op");
    if (op === "toggle") {
      await ctx.db.from("research_sources").update({ enabled: str(fd, "value") === "true" }).eq("id", id).eq("user_id", ctx.userId);
      return;
    }
    if (op === "delete") {
      await ctx.db.from("research_sources").delete().eq("id", id).eq("user_id", ctx.userId);
      return "Source removed (its topics are kept).";
    }
    if (op === "credibility") {
      const c = str(fd, "value");
      if (!["primary", "reputable", "community"].includes(c)) throw new Error("Invalid credibility");
      await ctx.db.from("research_sources").update({ credibility: c }).eq("id", id).eq("user_id", ctx.userId);
      return "Credibility updated.";
    }
    if (op === "fetch") {
      const r = await runCollection(ctx, { sourceIds: [id] });
      const s = r.stats as { inserted: number; fetched: number; sourcesFailed: number };
      if (s.sourcesFailed) throw new Error(r.errors[0] ?? "Fetch failed");
      return `Fetched ${s.fetched} items, ${s.inserted} new.`;
    }
    throw new Error("Unknown operation");
  }, ["/sources", "/research"]);
}
