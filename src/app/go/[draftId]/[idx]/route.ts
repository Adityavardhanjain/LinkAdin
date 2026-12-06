import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";
import { computeVisitorHash, isBotUserAgent, recordClickInStats, type ClickStats } from "@/server/services/publishing/click-tracker";

export const dynamic = "force-dynamic";

/**
 * First-party shortlink redirect for source links in published LinkedIn posts.
 * Filters out bots/link-preview crawlers (including LinkedInBot) and records real
 * human clicks + unique readers directly on the draft, with zero LinkedIn API
 * permissions required.
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ draftId: string; idx: string }> },
) {
  const { draftId, idx } = await params;
  const linkIndex = Number(idx);
  if (!/^[0-9a-f-]{36}$/i.test(draftId) || !Number.isInteger(linkIndex) || linkIndex < 0 || linkIndex > 10) {
    return new Response("Not found", { status: 404 });
  }

  const admin = createAdminClient();
  const { data: draft } = await admin
    .from("drafts")
    .select("id, source_links, generation_meta")
    .eq("id", draftId)
    .maybeSingle();

  const links = (draft?.source_links as { url?: string }[] | null) ?? [];
  const targetUrl = links[linkIndex]?.url ?? links[0]?.url;
  if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
    return new Response("Not found", { status: 404 });
  }

  // Filter out bots, prefetchers, and preview crawlers so counts reflect real human readers.
  const ua = req.headers.get("user-agent") ?? "";
  const purpose = (req.headers.get("purpose") ?? req.headers.get("sec-purpose") ?? "").toLowerCase();
  const isPrefetch = purpose.includes("prefetch") || purpose.includes("preview");

  if (!isPrefetch && !isBotUserAgent(ua)) {
    try {
      const forwarded = req.headers.get("x-forwarded-for") ?? "";
      const ip = forwarded.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "unknown";
      const salt = process.env.TOKEN_ENCRYPTION_KEY || "linkadin-click-salt";
      const visitorHash = computeVisitorHash(ip, ua, salt);

      const meta = ((draft?.generation_meta as Record<string, unknown> | null) ?? {});
      const prevStats = (meta.click_stats as Partial<ClickStats> | undefined);
      const updatedStats = recordClickInStats(prevStats, visitorHash, new Date().toISOString());

      await admin
        .from("drafts")
        .update({ generation_meta: { ...meta, click_stats: updatedStats } })
        .eq("id", draftId);
    } catch (e) {
      console.warn("[click-tracker] failed to record click:", e instanceof Error ? e.message : String(e));
    }
  }

  return NextResponse.redirect(targetUrl, {
    status: 302,
    headers: { "cache-control": "private, no-store, max-age=0" },
  });
}

/** Support HEAD requests from link checkers without counting them as human clicks. */
export async function HEAD(
  _req: NextRequest,
  { params }: { params: Promise<{ draftId: string; idx: string }> },
) {
  const { draftId, idx } = await params;
  const linkIndex = Number(idx);
  if (!/^[0-9a-f-]{36}$/i.test(draftId) || !Number.isInteger(linkIndex) || linkIndex < 0) {
    return new Response(null, { status: 404 });
  }
  const admin = createAdminClient();
  const { data: draft } = await admin.from("drafts").select("source_links").eq("id", draftId).maybeSingle();
  const links = (draft?.source_links as { url?: string }[] | null) ?? [];
  const targetUrl = links[linkIndex]?.url ?? links[0]?.url;
  if (!targetUrl) return new Response(null, { status: 404 });
  return NextResponse.redirect(targetUrl, { status: 302, headers: { "cache-control": "private, no-store" } });
}
