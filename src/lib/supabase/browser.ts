"use client";
import { createBrowserClient } from "@supabase/ssr";

/** Browser client — only used for the sign-in flow. Holds the anon key only. */
export function createBrowserSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("Supabase public environment variables are not configured.");
  return createBrowserClient(url, key);
}
