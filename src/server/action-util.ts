import "server-only";
import { revalidatePath } from "next/cache";
import { ConfigError } from "@/lib/env";

export interface ActionResult {
  ok: boolean;
  message: string;
}

/** Runs a server action body, converting thrown errors into a user-facing result. */
export async function act(fn: () => Promise<string | void>, revalidate: string[] = []): Promise<ActionResult> {
  try {
    const msg = await fn();
    for (const p of revalidate) revalidatePath(p, p === "/" ? "layout" : "page");
    return { ok: true, message: msg || "Done." };
  } catch (e) {
    // Re-throw Next.js control-flow errors (redirect/notFound).
    if (e && typeof e === "object" && "digest" in e && typeof (e as { digest: unknown }).digest === "string" && (e as { digest: string }).digest.startsWith("NEXT_")) throw e;
    const message = e instanceof ConfigError ? `Not configured: ${e.message}` : e instanceof Error ? e.message : String(e);
    console.error("[action]", message);
    return { ok: false, message };
  }
}

export function str(fd: FormData, key: string): string {
  const v = fd.get(key);
  return typeof v === "string" ? v.trim() : "";
}

export function list(fd: FormData, key: string): string[] {
  return str(fd, key)
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function num(fd: FormData, key: string, fallback: number): number {
  const n = Number(str(fd, key));
  return Number.isFinite(n) ? n : fallback;
}
