import { NextResponse, type NextRequest } from "next/server";
import { safeEqual } from "@/lib/crypto";
import { getLinkedInConfig } from "@/lib/env";
import { requireUser } from "@/lib/auth";
import { exchangeCode } from "@/server/services/publishing/linkedin-client";
import { saveConnection } from "@/server/services/publishing/tokens";

export const dynamic = "force-dynamic";

/** OAuth redirect target. Validates state, exchanges the code, stores encrypted tokens. */
export async function GET(req: NextRequest) {
  const { user } = await requireUser();
  const url = new URL(req.url);
  const back = (q: string) => {
    const res = NextResponse.redirect(new URL(`/settings?${q}`, req.url));
    res.cookies.delete({ name: "li_oauth_state", path: "/api/linkedin" });
    return res;
  };

  const error = url.searchParams.get("error");
  if (error) return back(`linkedin_error=${encodeURIComponent(url.searchParams.get("error_description") ?? error)}`);

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const expected = req.cookies.get("li_oauth_state")?.value;
  if (!code || !state || !expected || !safeEqual(state, expected)) {
    return back(`linkedin_error=${encodeURIComponent("Invalid or expired OAuth state. Please try connecting again.")}`);
  }

  try {
    const tokens = await exchangeCode(getLinkedInConfig(), code);
    await saveConnection(user.id, tokens);
    return back("linkedin=connected");
  } catch (e) {
    return back(`linkedin_error=${encodeURIComponent((e as Error).message.slice(0, 300))}`);
  }
}
