import "server-only";
import type { Draft, ResearchDossier } from "@/lib/types";
import { createAdminClient } from "@/lib/supabase/server";
import { buildCarouselSpec, renderCarouselPdf, type CarouselSlide } from "@/server/services/publishing/carousel";
import type { PipelineCtx } from "./context";

export interface StoredCarouselMeta {
  pdf_url: string;
  title: string;
  slides: CarouselSlide[];
  for_date: string;
}

/**
 * Generates, renders (1080x1350 PDF via next/og + pdf-lib), and stores a
 * Wednesday PDF carousel in Supabase Storage (`draft-media/carousels/{id}.pdf`),
 * recording its metadata on `drafts.generation_meta.carousel`.
 */
export async function ensureCarouselForDraft(
  ctx: PipelineCtx,
  draftId: string,
  forDate?: string,
): Promise<StoredCarouselMeta | null> {
  const admin = createAdminClient();
  const { data: draftRow, error: dErr } = await admin
    .from("drafts")
    .select("*")
    .eq("id", draftId)
    .eq("user_id", ctx.userId)
    .maybeSingle();
  if (dErr || !draftRow) throw new Error(dErr?.message ?? "Draft not found");
  const draft = draftRow as Draft;

  const meta = (draft.generation_meta ?? {}) as Record<string, unknown>;
  const existing = meta.carousel as StoredCarouselMeta | undefined;
  const targetDate = forDate ?? new Date().toISOString().slice(0, 10);
  if (existing?.pdf_url && existing.for_date === targetDate) {
    return existing;
  }

  const dossier = draft.dossier_id
    ? ((await admin.from("research_dossiers").select("*").eq("id", draft.dossier_id).maybeSingle()).data as ResearchDossier | null)
    : null;
  if (!dossier) return null;

  const spec = await buildCarouselSpec(ctx.llm(), { draft, dossier });
  if (!spec) return null;

  const { data: conn } = await admin
    .from("linkedin_connections")
    .select("member_name")
    .eq("user_id", ctx.userId)
    .maybeSingle();
  const authorLabel = (conn?.member_name as string | null) || "Editorial Desk";

  const { pdfBytes } = await renderCarouselPdf(spec, {
    coverImageUrl: draft.image_url,
    authorLabel,
  });

  const allowedMimeTypes = ["image/jpeg", "image/png", "image/gif", "application/pdf"];
  const { data: buckets } = await admin.storage.listBuckets();
  const bucket = (buckets ?? []).find((b) => b.name === "draft-media");
  if (!bucket) {
    const { error: cErr } = await admin.storage.createBucket("draft-media", { public: true, allowedMimeTypes });
    if (cErr) throw new Error(`Create draft-media bucket failed: ${cErr.message}`);
  } else {
    await admin.storage.updateBucket("draft-media", { public: true, allowedMimeTypes });
  }

  const objectPath = `carousels/${draftId}.pdf`;
  const { error: uErr } = await admin.storage.from("draft-media").upload(objectPath, pdfBytes, {
    contentType: "application/pdf",
    upsert: true,
    cacheControl: "31536000",
  });
  if (uErr) throw new Error(`Upload carousel PDF failed: ${uErr.message}`);

  const { data: pub } = admin.storage.from("draft-media").getPublicUrl(objectPath);
  const stored: StoredCarouselMeta = {
    pdf_url: pub.publicUrl,
    title: spec.title,
    slides: spec.slides,
    for_date: targetDate,
  };

  await admin
    .from("drafts")
    .update({
      generation_meta: {
        ...meta,
        carousel: stored,
      },
    })
    .eq("id", draftId)
    .eq("user_id", ctx.userId);

  return stored;
}
