import "server-only";
import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { env } from "@/lib/env";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- schema types are hand-written in lib/types.ts
export type Db = SupabaseClient<any, "public", any>;

/** User-scoped client (anon key + session cookie). All queries go through RLS. */
export async function createUserClient(): Promise<Db> {
  const cookieStore = await cookies();
  return createServerClient(env.supabaseUrl(), env.supabaseAnonKey(), {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (toSet) => {
        try {
          for (const { name, value, options } of toSet) cookieStore.set(name, value, options);
        } catch {
          // Called from a Server Component: cookies are read-only there. The proxy refreshes sessions.
        }
      },
    },
  });
}

let adminClient: Db | null = null;

/**
 * Service-role client. Bypasses RLS — use ONLY on the server, for automation
 * endpoints (after verifying the automation secret) and for token storage.
 * Always filter by user_id explicitly when using it.
 */
export function createAdminClient(): Db {
  if (!adminClient) {
    adminClient = createClient(env.supabaseUrl(), env.supabaseServiceRoleKey(), {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return adminClient;
}
