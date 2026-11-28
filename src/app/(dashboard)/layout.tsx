import { requireUser } from "@/lib/auth";
import { isLinkedInConfigured, isLlmConfigured } from "@/lib/env";
import { MobileNav, Sidebar } from "@/components/sidebar";
import { Card } from "@/components/ui";
import { ensureUserBootstrap } from "@/server/pipeline/bootstrap";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const supabaseReady =
    !!process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() &&
    !!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() &&
    !!process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!supabaseReady) {
    return (
      <div className="flex min-h-screen items-center justify-center px-4">
        <Card className="w-full max-w-lg p-7">
          <p className="font-serif text-2xl tracking-tight text-ink">Editorial Desk — Setup required</p>
          <p className="mt-2 text-sm text-ink-soft">
            Supabase environment variables are not configured yet. Copy <code className="font-mono">.env.example</code> to{" "}
            <code className="font-mono">.env.local</code>, run the SQL migrations in{" "}
            <code className="font-mono">supabase/migrations/</code>, and restart the server.
          </p>
          <p className="mt-3 text-xs text-ink-faint">
            Required to sign in: <code className="font-mono">NEXT_PUBLIC_SUPABASE_URL</code>,{" "}
            <code className="font-mono">NEXT_PUBLIC_SUPABASE_ANON_KEY</code>,{" "}
            <code className="font-mono">SUPABASE_SERVICE_ROLE_KEY</code>,{" "}
            <code className="font-mono">OWNER_USER_ID</code>, <code className="font-mono">ALLOWED_EMAILS</code>.
          </p>
        </Card>
      </div>
    );
  }

  const { user, db } = await requireUser();
  await ensureUserBootstrap(db, user.id);

  const [{ count: pending }, { count: attention }] = await Promise.all([
    db.from("drafts").select("id", { count: "exact", head: true }).eq("status", "pending_review"),
    db.from("publishing_schedule").select("id", { count: "exact", head: true }).eq("status", "needs_attention"),
  ]);
  const llm = isLlmConfigured();
  const linkedin = isLinkedInConfigured();

  return (
    <div className="flex min-h-screen">
      <Sidebar email={user.email ?? ""} pendingDrafts={pending ?? 0} attention={attention ?? 0} />
      <div className="min-w-0 flex-1">
        <MobileNav />
        {(!llm || !linkedin) && (
          <div className="border-b border-line bg-surface px-6 py-2 text-xs text-ink-soft lg:px-10">
            {!llm && (
              <span className="mr-4">
                <span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-bad align-middle" />
                LLM not configured — research collection works, but assessment, dossiers and writing are disabled. Set <code className="font-mono">LLM_PROVIDER</code>, <code className="font-mono">LLM_API_KEY</code>, <code className="font-mono">LLM_MODEL</code>.
              </span>
            )}
            {!linkedin && (
              <span>
                <span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-[#c08a1e] align-middle" />
                LinkedIn publishing pending — using the draft/export workflow.
              </span>
            )}
          </div>
        )}
        <main className="mx-auto max-w-6xl px-6 py-8 lg:px-10 lg:py-10">{children}</main>
      </div>
    </div>
  );
}
