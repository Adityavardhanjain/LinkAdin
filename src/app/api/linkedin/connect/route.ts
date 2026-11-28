import { NextResponse, type NextRequest } from "next/server";
import { randomToken } from "@/lib/crypto";
import { getLinkedInConfig } from "@/lib/env";
import { requireUser } from "@/lib/auth";
import { buildAuthorizationUrl } from "@/server/services/publishing/linkedin-client";

export const dynamic = "force-dynamic";

/** Starts the LinkedIn OAuth 2.0 authorization code flow (signed-in owner only). */
export async function GET(req: NextRequest) {
  await requireUser();
  let cfg;
  try {
    cfg = getLinkedInConfig();
  } catch (e) {
    return NextResponse.redirect(new URL(`/settings?linkedin_error=${encodeURIComponent((e as Error).message)}`, req.url));
  }
  const state = randomToken(24);
  const res = NextResponse.redirect(buildAuthorizationUrl(cfg, state));
  res.cookies.set("li_oauth_state", state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/linkedin",
    maxAge: 600,
  });
  return res;
}
