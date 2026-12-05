"use server";

import { userPipelineCtx } from "@/lib/auth";
import { act, str, type ActionResult } from "@/server/action-util";
import { runAnalyticsSync } from "@/server/pipeline/analytics";

const METRIC_FIELDS = ["impressions", "members_reached", "reactions", "comments", "reposts", "profile_views"] as const;

/** Manually entered metrics are stored with data_source = 'manual' and labelled as such everywhere. */
export async function addManualMetricsAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return act(async () => {
    const ctx = await userPipelineCtx();
    const postId = str(fd, "publishedPostId");
    const { data: post } = await ctx.db.from("published_posts").select("id").eq("id", postId).eq("user_id", ctx.userId).maybeSingle();
    if (!post) throw new Error("Post not found");
    const row: Record<string, unknown> = { user_id: ctx.userId, published_post_id: postId, data_source: "manual", notes: str(fd, "notes") || null };
    let any = false;
    for (const f of METRIC_FIELDS) {
      const raw = str(fd, f);
      if (raw === "") {
        row[f] = null; // unknown stays unknown
        continue;
      }
      const n = Number(raw.replace(/[, _]/g, ""));
      if (!Number.isInteger(n) || n < 0) throw new Error(`${f.replace("_", " ")} must be a whole number ≥ 0`);
      row[f] = n;
      any = true;
    }
    if (!any) throw new Error("Enter at least one metric.");
    const { error } = await ctx.db.from("post_metrics").insert(row);
    if (error) throw new Error(error.message);
    return "Metrics recorded (manual entry).";
  }, ["/analytics", "/"]);
}

export async function syncLinkedInAnalyticsNowAction(): Promise<ActionResult> {
  return act(async () => {
    const r = await runAnalyticsSync(await userPipelineCtx());
    const s = r.stats as { skipped?: boolean; reason?: string; synced?: number; posts?: number };
    if (s.skipped) throw new Error(s.reason ?? "Analytics sync skipped.");
    return `Synced metrics for ${s.synced ?? 0}/${s.posts ?? 0} published posts from LinkedIn API.`;
  }, ["/analytics", "/"]);
}

function splitCsvLine(line: string, delim: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delim && !inQuotes) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function cleanInt(v: string | undefined): number | null {
  if (!v) return null;
  const cleaned = v.replace(/[, _"%]/g, "").trim();
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
}

/**
 * Bulk-imports metrics pasted from LinkedIn's native Analytics CSV/TSV export
 * (Top Posts table: Post URL, Publish Date, Impressions, Engagements / Likes / Comments / Reposts).
 */
export async function importAnalyticsCsvAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return act(async () => {
    const ctx = await userPipelineCtx();
    const raw = String(fd.get("csv") ?? "").trim();
    if (!raw) throw new Error("Paste CSV or tab-separated rows from your LinkedIn Analytics export.");

    const { data: posts } = await ctx.db
      .from("published_posts")
      .select("id, linkedin_post_urn, post_url, published_at")
      .eq("user_id", ctx.userId)
      .order("published_at", { ascending: false })
      .limit(1000);
    if (!posts?.length) throw new Error("No published posts found to match against.");

    const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const delim = lines[0]?.includes("\t") ? "\t" : ",";
    const rows = lines.map((l) => splitCsvLine(l, delim));

    // Detect header row (LinkedIn exports sometimes put notes above the header).
    let headerIdx = rows.findIndex((r) => r.some((c) => /url|link|urn/i.test(c)) && r.some((c) => /impression/i.test(c)));
    let colUrl = 0;
    let colImpr = 1;
    let colReact = 2;
    let colComm = 3;
    let colRepost = 4;
    let colReach = -1;

    if (headerIdx >= 0) {
      const h = rows[headerIdx].map((c) => c.toLowerCase());
      colUrl = h.findIndex((c) => /url|link|urn/.test(c));
      colImpr = h.findIndex((c) => /impression/.test(c));
      colReact = h.findIndex((c) => /reaction|like/.test(c));
      colComm = h.findIndex((c) => /comment/.test(c));
      colRepost = h.findIndex((c) => /repost|reshare|share/.test(c));
      colReach = h.findIndex((c) => /member|reach|unique/.test(c));
    } else {
      headerIdx = -1;
    }

    let matched = 0;
    for (let i = headerIdx + 1; i < rows.length; i++) {
      const r = rows[i];
      const urlCell = colUrl >= 0 ? r[colUrl] ?? "" : "";
      const digits = urlCell.match(/(\d{15,22})/)?.[1] ?? null;
      if (!digits && !urlCell.includes("linkedin.com")) continue;

      const post = posts.find(
        (p) =>
          (digits && (p.linkedin_post_urn?.includes(digits) || p.post_url?.includes(digits))) ||
          (p.post_url && urlCell && p.post_url.replace(/\/$/, "") === urlCell.replace(/\/$/, "")),
      );
      if (!post) continue;

      const impressions = colImpr >= 0 ? cleanInt(r[colImpr]) : null;
      const reactions = colReact >= 0 ? cleanInt(r[colReact]) : null;
      const comments = colComm >= 0 ? cleanInt(r[colComm]) : null;
      const reposts = colRepost >= 0 ? cleanInt(r[colRepost]) : null;
      const members_reached = colReach >= 0 ? cleanInt(r[colReach]) : null;
      if ([impressions, reactions, comments, reposts, members_reached].every((x) => x === null)) continue;

      await ctx.db.from("post_metrics").insert({
        user_id: ctx.userId,
        published_post_id: post.id,
        impressions,
        members_reached,
        reactions,
        comments,
        reposts,
        data_source: "manual",
        notes: "Imported from LinkedIn Analytics export",
      });
      matched++;
    }

    if (!matched) {
      throw new Error("No rows matched your published post URLs/URNs. Include a header or columns: Post URL, Impressions, Reactions, Comments, Reposts.");
    }
    return `Imported metrics for ${matched} post(s). Sunday's optimization job will analyze all-time performance automatically.`;
  }, ["/analytics", "/"]);
}
