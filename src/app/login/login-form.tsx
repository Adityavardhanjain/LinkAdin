"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button, Card, Field, Input, Notice } from "@/components/ui";
import { createBrowserSupabase } from "@/lib/supabase/browser";

export function LoginForm() {
  const params = useSearchParams();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"magic" | "password">("magic");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const err = params.get("error");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const supabase = createBrowserSupabase();
      if (mode === "magic") {
        const { error } = await supabase.auth.signInWithOtp({
          email,
          options: { emailRedirectTo: `${window.location.origin}/auth/callback`, shouldCreateUser: false },
        });
        if (error) throw error;
        setMsg({ ok: true, text: "Check your inbox for a sign-in link." });
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
        router.replace("/");
        router.refresh();
      }
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Sign-in failed" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="w-full max-w-sm p-7">
      <p className="font-serif text-2xl tracking-tight text-ink">Editorial Desk</p>
      <p className="mt-1 text-sm text-ink-soft">Sign in to your private research and publishing desk.</p>
      {err === "not_allowed" && (
        <div className="mt-4">
          <Notice tone="bad" title="Not authorised">This account is not on the allow-list (ALLOWED_EMAILS).</Notice>
        </div>
      )}
      {err === "auth_failed" && (
        <div className="mt-4">
          <Notice tone="bad" title="Sign-in link invalid or expired">Request a new one.</Notice>
        </div>
      )}
      <form onSubmit={submit} className="mt-6 space-y-4">
        <Field label="Email">
          <Input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        {mode === "password" && (
          <Field label="Password">
            <Input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
        )}
        <Button type="submit" variant="primary" className="w-full" disabled={busy}>
          {busy ? "Working…" : mode === "magic" ? "Send sign-in link" : "Sign in"}
        </Button>
        {msg && <p className={msg.ok ? "text-xs text-good" : "text-xs text-bad"}>{msg.text}</p>}
      </form>
      <button type="button" onClick={() => setMode(mode === "magic" ? "password" : "magic")} className="mt-4 text-xs text-ink-faint hover:text-ink">
        {mode === "magic" ? "Use a password instead" : "Use a magic link instead"}
      </button>
    </Card>
  );
}
