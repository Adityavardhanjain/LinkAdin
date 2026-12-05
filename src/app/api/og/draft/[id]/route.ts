import { requireUser } from "@/lib/auth";
import { renderEditorialCardPng } from "@/server/services/publishing/card-image";

export const dynamic = "force-dynamic";

/** Renders the automatic 1200x628 editorial card PNG preview for a draft in the dashboard. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { db } = await requireUser();
  const { data: d } = await db.from("drafts").select("title, content, pillar_id, source_links").eq("id", id).maybeSingle();
  if (!d) return new Response("Not found", { status: 404 });

  const { data: pillar } = d.pillar_id
    ? await db.from("content_pillars").select("name").eq("id", d.pillar_id).maybeSingle()
    : { data: null };

  const firstSourceUrl = ((d.source_links as { url?: string }[] | null) ?? [])[0]?.url ?? null;
  let sourceDomain: string | null = null;
  if (firstSourceUrl) {
    try {
      sourceDomain = new URL(firstSourceUrl).hostname;
    } catch {
      sourceDomain = null;
    }
  }
  const firstParagraph =
    (d.content as string)
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .find((p) => p.length > 30 && !/^Sources?:/i.test(p)) ?? "";

  const bytes = await renderEditorialCardPng({
    pillar: (pillar?.name as string | undefined) ?? null,
    title: (d.title as string) || "Technical Insight",
    takeaway: firstParagraph,
    sourceDomain,
  });

  return new Response(bytes, {
    headers: {
      "content-type": "image/png",
      "cache-control": "no-store",
    },
  });
}
