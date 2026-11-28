import "server-only";
import { redirect } from "next/navigation";
import { cache } from "react";
import type { User } from "@supabase/supabase-js";
import { env } from "@/lib/env";
import { createUserClient, type Db } from "@/lib/supabase/server";
import { getLlm } from "@/server/llm";
import type { PipelineCtx } from "@/server/pipeline/context";

export function isEmailAllowed(email: string | undefined | null): boolean {
  const allowed = env.allowedEmails();
  if (!allowed.length) return false; // fail closed: single-user app must list its owner
  return !!email && allowed.includes(email.toLowerCase());
}

/** Resolves the signed-in, allow-listed user or redirects to /login. Cached per request. */
export const requireUser = cache(async (): Promise<{ user: User; db: Db }> => {
  const db = await createUserClient();
  const { data, error } = await db.auth.getUser();
  if (error || !data.user) redirect("/login");
  if (!isEmailAllowed(data.user.email)) redirect("/login?error=not_allowed");
  return { user: data.user, db };
});

/** Pipeline context for dashboard-initiated actions (RLS-scoped client). */
export async function userPipelineCtx(): Promise<PipelineCtx> {
  const { user, db } = await requireUser();
  return { db, userId: user.id, trigger: "manual", llm: getLlm };
}
