import "server-only";
import { safeEqual } from "@/lib/crypto";
import { env } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/server";
import { getLlm } from "@/server/llm";
import type { PipelineCtx } from "@/server/pipeline/context";
import { ensureUserBootstrap } from "@/server/pipeline/bootstrap";

/**
 * Authenticates an automation (n8n) request via the shared secret header and
 * returns a service-role pipeline context scoped to OWNER_USER_ID.
 */
export async function automationCtx(req: Request): Promise<PipelineCtx | Response> {
  let secret: string;
  try {
    secret = env.automationSecret();
  } catch {
    return Response.json({ error: "AUTOMATION_API_SECRET is not configured" }, { status: 503 });
  }
  const provided = req.headers.get("x-automation-secret") ?? "";
  if (!provided || !safeEqual(provided, secret)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  let userId: string;
  try {
    userId = env.ownerUserId();
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 503 });
  }
  const db = createAdminClient();
  await ensureUserBootstrap(db, userId);
  return { db, userId, trigger: "automation", llm: getLlm };
}
