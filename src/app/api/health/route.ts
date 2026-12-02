import { isLinkedInConfigured, isLlmConfigured } from "@/lib/env";

export const dynamic = "force-dynamic";

/** Liveness + configuration presence (booleans only — never values). */
export async function GET() {
  const has = (k: string) => !!process.env[k]?.trim();
  return Response.json({
    ok: true,
    configured: {
      supabase: has("NEXT_PUBLIC_SUPABASE_URL") && has("NEXT_PUBLIC_SUPABASE_ANON_KEY") && has("SUPABASE_SERVICE_ROLE_KEY"),
      owner: has("OWNER_USER_ID"),
      automationSecret: has("AUTOMATION_API_SECRET"),
      cronSecret: has("CRON_SECRET"),
      llm: isLlmConfigured(),
      linkedin: isLinkedInConfigured(),
    },
  });
}
