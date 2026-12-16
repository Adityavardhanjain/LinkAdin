import { safeEqual } from "@/lib/crypto";
import { env } from "@/lib/env";
import { errorMessage } from "@/lib/http";
import { createAdminClient } from "@/lib/supabase/server";
import { getLlm } from "@/server/llm";
import { ensureUserBootstrap } from "@/server/pipeline/bootstrap";
import { runAnalyticsSync } from "@/server/pipeline/analytics";
import { runPublishDue } from "@/server/pipeline/publish";

export const dynamic = "force-dynamic";
export const maxDuration = 180;

/**
 * Native Vercel Cron endpoint for daily scheduled publishing (09:05 IST = 03:35 UTC).
 * Authenticates via Vercel's `Authorization: Bearer <CRON_SECRET>` header
 * (or `x-automation-secret: <AUTOMATION_API_SECRET>`).
 */
export async function GET(req: Request) {
  const expectedCron = process.env.CRON_SECRET?.trim();
  const expectedAuto = process.env.AUTOMATION_API_SECRET?.trim();
  const auth = req.headers.get("authorization") ?? "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  const headerSecret = req.headers.get("x-automation-secret")?.trim() ?? "";

  const ok =
    (!!expectedCron && !!bearer && safeEqual(bearer, expectedCron)) ||
    (!!expectedAuto && !!bearer && safeEqual(bearer, expectedAuto)) ||
    (!!expectedAuto && !!headerSecret && safeEqual(headerSecret, expectedAuto));

  if (!ok) return Response.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const userId = env.ownerUserId();
    const db = createAdminClient();
    await ensureUserBootstrap(db, userId);
    const result = await runPublishDue({ db, userId, trigger: "automation", llm: getLlm });
    let analytics: unknown = null;
    try {
      analytics = await runAnalyticsSync({ db, userId, trigger: "automation", llm: getLlm });
    } catch (ae) {
      console.warn("[cron:publish] analytics sync non-blocking warning:", errorMessage(ae));
    }
    return Response.json({ ok: true, task: "publish", result, analytics });
  } catch (e) {
    console.error("[cron:publish]", errorMessage(e));
    return Response.json({ ok: false, error: errorMessage(e) }, { status: 500 });
  }
}
