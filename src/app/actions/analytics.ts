"use server";

import { userPipelineCtx } from "@/lib/auth";
import { extractPostMetricRows, parseCsvRows, type ParsedPostMetricRow } from "@/lib/metrics-import";
import { readXlsxSheets } from "@/lib/xlsx-lite";
import { act, str, type ActionResult } from "@/server/action-util";
import { runAnalyticsSync } from "@/server/pipeline/analytics";
import type { PipelineCtx } from "@/server/pipeline/context";

const METRIC_FIELDS = ["impressions", "members_reached", "reactions", "comments", "reposts", "profile_views"] as const;
const MAX_XLSX_BYTES = 5 * 1024 * 1024;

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

async function importParsedMetricRows(ctx: PipelineCtx, parsedRows: ParsedPostMetricRow[], sourceLabel: string): Promise<number> {
  const { data: posts } = await ctx.db
    .from("published_posts")
    .select("id, linkedin_post_urn, post_url, published_at")
    .eq("user_id", ctx.userId)
    .order("published_at", { ascending: false })
    .limit(1000);
  if (!posts?.length) throw new Error("No published posts found to match against.");

  let matched = 0;
  for (const r of parsedRows) {
    const digits = r.postUrl.match(/(\d{15,22})/)?.[1] ?? null;
    const post = posts.find(
      (p) =>
        (digits && (p.linkedin_post_urn?.includes(digits) || p.post_url?.includes(digits))) ||
        (p.post_url && r.postUrl && p.post_url.replace(/\/$/, "") === r.postUrl.replace(/\/$/, "")),
    );
    if (!post) continue;

    // `post_metrics` has no dedicated `engagements` column; preserve it in notes when exported by LinkedIn XLSX.
    const notes = r.engagements !== null ? `${sourceLabel} (engagements=${r.engagements})` : sourceLabel;
    await ctx.db.from("post_metrics").insert({
      user_id: ctx.userId,
      published_post_id: post.id,
      impressions: r.impressions,
      members_reached: r.membersReached,
      reactions: r.reactions,
      comments: r.comments,
      reposts: r.reposts,
      data_source: "manual",
      notes,
    });
    matched++;
  }
  return matched;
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
    const parsedRows = extractPostMetricRows(parseCsvRows(raw));
    const matched = await importParsedMetricRows(ctx, parsedRows, "Imported from LinkedIn CSV export");
    if (!matched) {
      throw new Error("No rows matched your published post URLs/URNs. Include a header or columns: Post URL, Impressions, Reactions, Comments, Reposts.");
    }
    return `Imported metrics for ${matched} post(s). Weekly optimization will analyze all-time performance automatically.`;
  }, ["/analytics", "/"]);
}

/**
 * Bulk-imports LinkedIn → Analytics → Content → Export `.xlsx` workbook
 * (parses "TOP POSTS" side-by-side Impressions + Engagements tables and merges by Post URL).
 */
export async function importAnalyticsXlsxAction(_: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return act(async () => {
    const ctx = await userPipelineCtx();
    const file = fd.get("file");
    if (!(file instanceof File) || file.size === 0) throw new Error("Choose a LinkedIn Analytics .xlsx file to upload.");
    if (!/\.xlsx$/i.test(file.name)) throw new Error("Only .xlsx files from LinkedIn Analytics export are supported.");
    if (file.size > MAX_XLSX_BYTES) throw new Error("Workbook exceeds 5 MB limit.");

    const bytes = new Uint8Array(await file.arrayBuffer());
    const sheets = readXlsxSheets(bytes);
    const orderedNames = [
      ...Object.keys(sheets).filter((n) => /top\s*posts?/i.test(n)),
      ...Object.keys(sheets).filter((n) => !/top\s*posts?/i.test(n)),
    ];
    const parsedRows: ParsedPostMetricRow[] = [];
    for (const name of orderedNames) {
      const extracted = extractPostMetricRows(sheets[name] ?? []);
      if (extracted.length) {
        parsedRows.push(...extracted);
        break;
      }
    }
    if (!parsedRows.length) {
      throw new Error("Could not find a TOP POSTS table with Post URL and Impressions/Engagements columns inside that .xlsx file.");
    }

    const matched = await importParsedMetricRows(ctx, parsedRows, "Imported from LinkedIn XLSX export");
    if (!matched) {
      throw new Error(`Parsed ${parsedRows.length} row(s), but none matched your published post URLs/URNs in LinkAdin.`);
    }
    return `Imported LinkedIn XLSX metrics for ${matched} post(s).`;
  }, ["/analytics", "/"]);
}
