import "server-only";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { env, getLinkedInConfig } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/server";
import { getMemberIdentity, refreshAccessToken, type TokenResponse } from "./linkedin-client";

/**
 * Token storage. Tokens are AES-256-GCM encrypted with TOKEN_ENCRYPTION_KEY and
 * stored in linkedin_connections, which only the service role can read.
 * Nothing here is ever returned to the browser.
 */

export interface ConnectionStatus {
  connected: boolean;
  memberName: string | null;
  memberUrn: string | null;
  scopes: string[];
  expiresAt: string | null;
  expired: boolean;
  canPost: boolean;
  canReadAnalytics: boolean;
}

export async function saveConnection(userId: string, tokens: TokenResponse): Promise<void> {
  const key = env.tokenEncryptionKey();
  const identity = await getMemberIdentity(tokens.access_token);
  const now = Date.now();
  const { error } = await createAdminClient()
    .from("linkedin_connections")
    .upsert({
      user_id: userId,
      member_urn: identity.memberUrn,
      member_name: identity.name,
      scopes: (tokens.scope ?? "").split(/[\s,]+/).filter(Boolean),
      access_token_ciphertext: encryptSecret(tokens.access_token, key),
      refresh_token_ciphertext: tokens.refresh_token ? encryptSecret(tokens.refresh_token, key) : null,
      access_token_expires_at: new Date(now + tokens.expires_in * 1000).toISOString(),
      refresh_token_expires_at: tokens.refresh_token_expires_in ? new Date(now + tokens.refresh_token_expires_in * 1000).toISOString() : null,
    });
  if (error) throw new Error(`Failed to store LinkedIn connection: ${error.message}`);
}

export async function deleteConnection(userId: string): Promise<void> {
  await createAdminClient().from("linkedin_connections").delete().eq("user_id", userId);
}

export async function getConnectionStatus(userId: string): Promise<ConnectionStatus> {
  const empty: ConnectionStatus = { connected: false, memberName: null, memberUrn: null, scopes: [], expiresAt: null, expired: false, canPost: false, canReadAnalytics: false };
  let data: Record<string, unknown> | null = null;
  try {
    const res = await createAdminClient()
      .from("linkedin_connections")
      .select("member_urn, member_name, scopes, access_token_expires_at")
      .eq("user_id", userId)
      .maybeSingle();
    data = res.data;
  } catch {
    return empty;
  }
  if (!data) return empty;
  const expiresAt = (data.access_token_expires_at as string | null) ?? null;
  const expired = !!expiresAt && new Date(expiresAt).getTime() < Date.now();
  const scopes = (data.scopes as string[]) ?? [];
  return {
    connected: true,
    memberName: (data.member_name as string | null) ?? null,
    memberUrn: data.member_urn as string,
    scopes,
    expiresAt,
    expired,
    canPost: !expired && (scopes.length === 0 || scopes.includes("w_member_social")),
    canReadAnalytics: !expired && scopes.includes("r_member_postAnalytics"),
  };
}

/** Returns a usable access token, refreshing if possible. Never logs token values. */
export async function getValidAccessToken(userId: string): Promise<{ ok: true; accessToken: string; memberUrn: string; scopes: string[] } | { ok: false; reason: string }> {
  let cfg;
  let key;
  try {
    cfg = getLinkedInConfig();
    key = env.tokenEncryptionKey();
  } catch (e) {
    return { ok: false, reason: `LinkedIn publishing is not configured: ${(e as Error).message}` };
  }
  const admin = createAdminClient();
  const { data, error } = await admin.from("linkedin_connections").select("*").eq("user_id", userId).maybeSingle();
  if (error) return { ok: false, reason: `Could not load LinkedIn connection: ${error.message}` };
  if (!data) return { ok: false, reason: "LinkedIn account is not connected" };

  const expiresAt = data.access_token_expires_at ? new Date(data.access_token_expires_at).getTime() : Infinity;
  if (expiresAt - Date.now() > 5 * 60_000) {
    return { ok: true, accessToken: decryptSecret(data.access_token_ciphertext, key), memberUrn: data.member_urn, scopes: data.scopes ?? [] };
  }
  if (!data.refresh_token_ciphertext) {
    return { ok: false, reason: "LinkedIn access token has expired — reconnect your account in Settings" };
  }
  try {
    const refreshed = await refreshAccessToken(cfg, decryptSecret(data.refresh_token_ciphertext, key));
    await admin
      .from("linkedin_connections")
      .update({
        access_token_ciphertext: encryptSecret(refreshed.access_token, key),
        access_token_expires_at: new Date(Date.now() + refreshed.expires_in * 1000).toISOString(),
        ...(refreshed.refresh_token ? { refresh_token_ciphertext: encryptSecret(refreshed.refresh_token, key) } : {}),
      })
      .eq("user_id", userId);
    return { ok: true, accessToken: refreshed.access_token, memberUrn: data.member_urn, scopes: data.scopes ?? [] };
  } catch (e) {
    return { ok: false, reason: `LinkedIn token refresh failed — reconnect your account (${(e as Error).message})` };
  }
}
