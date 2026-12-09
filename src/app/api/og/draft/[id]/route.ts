import { requireUser } from "@/lib/auth";
import { renderEditorialCardPng, type VisualCardSpec } from "@/server/services/publishing/card-image";

export const dynamic = "force-dynamic";

/** Renders the 1080x1350 (4:5 portrait) structured visual infographic PNG preview for a draft. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { db } = await requireUser();
  const { data: d } = await db
    .from("drafts")
    .select("title, content, pillar_id, source_links, generation_meta")
    .eq("id", id)
    .maybeSingle();
  if (!d) return new Response("Not found", { status: 404 });

  const { data: pillar } = d.pillar_id
    ? await db.from("content_pillars").select("name").eq("id", d.pillar_id).maybeSingle()
    : { data: null };

  const links = (d.source_links as { url?: string; title?: string }[] | null) ?? [];
  const firstSourceUrl = links[0]?.url ?? null;
  let sourceDomain: string | null = null;
  if (firstSourceUrl) {
    try {
      sourceDomain = new URL(firstSourceUrl).hostname;
    } catch {
      sourceDomain = null;
    }
  }
  const meta = (d.generation_meta as Record<string, unknown> | null) ?? {};
  const spec = (meta.visual_card as VisualCardSpec | undefined) ?? null;

  const bytes = await renderEditorialCardPng({
    pillar: (pillar?.name as string | undefined) ?? null,
    title: (d.title as string) || "Technical Breakdown",
    takeaway: (d.content as string) || "",
    sourceName: links[0]?.title ?? null,
    sourceDomain,
    spec,
  });

  return new Response(bytes, {
    headers: {
      "content-type": "image/png",
      "cache-control": "no-store",
    },
  });
}
