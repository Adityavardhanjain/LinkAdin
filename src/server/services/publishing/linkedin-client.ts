import type { LinkedInConfig } from "@/lib/env";

/**
 * Official LinkedIn API client (no browser automation, ever).
 * - OAuth 2.0 authorization code flow: https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow
 * - Member identity (OpenID Connect userinfo): GET https://api.linkedin.com/v2/userinfo
 * - Posts API: POST https://api.linkedin.com/rest/posts (headers LinkedIn-Version, X-Restli-Protocol-Version: 2.0.0)
 * - Member post analytics: GET https://api.linkedin.com/rest/memberCreatorPostAnalytics (requires r_member_postAnalytics)
 */

const AUTH_URL = "https://www.linkedin.com/oauth/v2/authorization";
const TOKEN_URL = "https://www.linkedin.com/oauth/v2/accessToken";
const USERINFO_URL = "https://api.linkedin.com/v2/userinfo";
const POSTS_URL = "https://api.linkedin.com/rest/posts";
const IMAGES_URL = "https://api.linkedin.com/rest/images?action=initializeUpload";
const DOCUMENTS_URL = "https://api.linkedin.com/rest/documents?action=initializeUpload";
const SOCIAL_ACTIONS_URL = "https://api.linkedin.com/rest/socialActions";
const ANALYTICS_URL = "https://api.linkedin.com/rest/memberCreatorPostAnalytics";

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export function buildAuthorizationUrl(cfg: Pick<LinkedInConfig, "clientId" | "redirectUri" | "scopes">, state: string): string {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    state,
    scope: cfg.scopes.join(" "),
  });
  return `${AUTH_URL}?${params}`;
}

export interface TokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  refresh_token_expires_in?: number;
  scope?: string;
}

async function tokenRequest(fetchImpl: FetchLike, body: URLSearchParams): Promise<TokenResponse> {
  const res = await fetchImpl(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`LinkedIn token endpoint returned ${res.status}: ${text.slice(0, 300)}`);
  const data = JSON.parse(text) as TokenResponse;
  if (!data.access_token) throw new Error("LinkedIn token response missing access_token");
  return data;
}

export function exchangeCode(cfg: LinkedInConfig, code: string, fetchImpl: FetchLike = fetch): Promise<TokenResponse> {
  return tokenRequest(
    fetchImpl,
    new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: cfg.redirectUri,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
    }),
  );
}

/** Programmatic refresh tokens are only issued to some LinkedIn apps; callers must handle their absence. */
export function refreshAccessToken(cfg: LinkedInConfig, refreshToken: string, fetchImpl: FetchLike = fetch): Promise<TokenResponse> {
  return tokenRequest(
    fetchImpl,
    new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
    }),
  );
}

export interface MemberIdentity {
  sub: string;
  name: string | null;
  memberUrn: string;
}

export async function getMemberIdentity(accessToken: string, fetchImpl: FetchLike = fetch): Promise<MemberIdentity> {
  const res = await fetchImpl(USERINFO_URL, { headers: { authorization: `Bearer ${accessToken}` } });
  const text = await res.text();
  if (!res.ok) throw new Error(`LinkedIn userinfo returned ${res.status}: ${text.slice(0, 300)}`);
  const data = JSON.parse(text) as { sub?: string; name?: string };
  if (!data.sub) throw new Error("LinkedIn userinfo response missing 'sub'");
  return { sub: data.sub, name: data.name ?? null, memberUrn: `urn:li:person:${data.sub}` };
}

export type CreatePostOutcome =
  | { kind: "success"; postUrn: string; status: number }
  | { kind: "retryable"; status: number | null; error: string; retryAfterSec?: number }
  | { kind: "permanent"; status: number; error: string }
  | { kind: "ambiguous"; status: number | null; error: string };

export interface PostMedia {
  id: string; // urn:li:image:... or urn:li:document:...
  altText?: string;
  title?: string;
}

export function buildPostPayload(authorUrn: string, commentary: string, media?: PostMedia) {
  const mediaBody: Record<string, string> = {};
  if (media) {
    mediaBody.id = media.id;
    if (media.title) mediaBody.title = media.title.slice(0, 120);
    if (media.altText) mediaBody.altText = media.altText.slice(0, 120);
  }
  return {
    author: authorUrn,
    commentary,
    visibility: "PUBLIC",
    distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
    ...(media ? { content: { media: mediaBody } } : {}),
    lifecycleState: "PUBLISHED",
    isReshareDisabledByAuthor: false,
  };
}

export function buildResharePayload(authorUrn: string, parentUrn: string, commentary = "") {
  return {
    author: authorUrn,
    commentary,
    visibility: "PUBLIC",
    distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
    lifecycleState: "PUBLISHED",
    isReshareDisabledByAuthor: false,
    reshareContext: {
      parent: parentUrn,
    },
  };
}

const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/jpg", "image/png", "image/gif"]);
const MIN_IMAGE_BYTES = 10 * 1024; // Reject tiny <10 KB icons / social buttons / 1x1 pixels
const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB safety cap

/**
 * Uploads raw image bytes (JPG, PNG, or GIF) via the official LinkedIn Images API
 * (initializeUpload -> PUT binary) and returns the `urn:li:image:...` identifier.
 */
export async function uploadImageBytes(
  opts: { accessToken: string; apiVersion: string; ownerUrn: string; bytes: ArrayBuffer; contentType: string; timeoutMs?: number },
  fetchImpl: FetchLike = fetch,
): Promise<{ ok: true; imageUrn: string } | { ok: false; reason: string }> {
  try {
    const initRes = await fetchImpl(IMAGES_URL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${opts.accessToken}`,
        "content-type": "application/json",
        "LinkedIn-Version": opts.apiVersion,
        "X-Restli-Protocol-Version": "2.0.0",
      },
      body: JSON.stringify({ initializeUploadRequest: { owner: opts.ownerUrn } }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 15000),
    });
    const initText = await initRes.text();
    if (!initRes.ok) return { ok: false, reason: `LinkedIn initializeUpload ${initRes.status}: ${initText.slice(0, 200)}` };
    const parsed = JSON.parse(initText) as { value?: { uploadUrl?: string; image?: string } };
    const uploadUrl = parsed.value?.uploadUrl;
    const imageUrn = parsed.value?.image;
    if (!uploadUrl || !imageUrn) return { ok: false, reason: "LinkedIn initializeUpload missing uploadUrl or image URN" };

    const putRes = await fetchImpl(uploadUrl, {
      method: "PUT",
      headers: { authorization: `Bearer ${opts.accessToken}`, "content-type": opts.contentType },
      body: opts.bytes,
      signal: AbortSignal.timeout(opts.timeoutMs ?? 20000),
    });
    if (!putRes.ok) return { ok: false, reason: `LinkedIn image upload PUT returned ${putRes.status}` };
    return { ok: true, imageUrn };
  } catch (e) {
    return { ok: false, reason: `LinkedIn image upload failed: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/**
 * Downloads an image from a public URL and uploads it via the official LinkedIn
 * Images API. Rejects tiny icons (<10 KB) so callers can fall back to a generated card.
 */
export async function uploadImageFromUrl(
  opts: { accessToken: string; apiVersion: string; ownerUrn: string; imageUrl: string; timeoutMs?: number },
  fetchImpl: FetchLike = fetch,
): Promise<{ ok: true; imageUrn: string } | { ok: false; reason: string }> {
  let bytes: ArrayBuffer;
  let contentType: string;
  try {
    const imgRes = await fetchImpl(opts.imageUrl, {
      headers: { accept: "image/jpeg,image/png,image/gif" },
      signal: AbortSignal.timeout(opts.timeoutMs ?? 15000),
    });
    if (!imgRes.ok) return { ok: false, reason: `Image fetch returned ${imgRes.status}` };
    const rawType = (imgRes.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    contentType = rawType === "image/jpg" ? "image/jpeg" : rawType;
    if (!ALLOWED_IMAGE_TYPES.has(contentType)) {
      return { ok: false, reason: `Unsupported image type "${rawType || "unknown"}" (LinkedIn accepts JPG, PNG, GIF)` };
    }
    bytes = await imgRes.arrayBuffer();
    if (bytes.byteLength < MIN_IMAGE_BYTES || bytes.byteLength > MAX_IMAGE_BYTES) {
      return { ok: false, reason: `Image size ${bytes.byteLength} bytes out of range (min ${MIN_IMAGE_BYTES}B)` };
    }
  } catch (e) {
    return { ok: false, reason: `Could not download image: ${e instanceof Error ? e.message : String(e)}` };
  }

  return uploadImageBytes({ ...opts, bytes, contentType }, fetchImpl);
}

/**
 * Uploads raw PDF bytes via the official LinkedIn Documents API
 * (initializeUpload -> PUT binary) and returns the `urn:li:document:...` URN.
 */
export async function uploadDocumentBytes(
  opts: { accessToken: string; apiVersion: string; ownerUrn: string; bytes: ArrayBuffer; timeoutMs?: number },
  fetchImpl: FetchLike = fetch,
): Promise<{ ok: true; documentUrn: string } | { ok: false; reason: string }> {
  try {
    const initRes = await fetchImpl(DOCUMENTS_URL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${opts.accessToken}`,
        "content-type": "application/json",
        "LinkedIn-Version": opts.apiVersion,
        "X-Restli-Protocol-Version": "2.0.0",
      },
      body: JSON.stringify({ initializeUploadRequest: { owner: opts.ownerUrn } }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 15000),
    });
    const initText = await initRes.text();
    if (!initRes.ok) return { ok: false, reason: `LinkedIn documents initializeUpload ${initRes.status}: ${initText.slice(0, 200)}` };
    const parsed = JSON.parse(initText) as { value?: { uploadUrl?: string; document?: string } };
    const uploadUrl = parsed.value?.uploadUrl;
    const documentUrn = parsed.value?.document;
    if (!uploadUrl || !documentUrn) return { ok: false, reason: "LinkedIn documents initializeUpload missing uploadUrl or document URN" };

    const putRes = await fetchImpl(uploadUrl, {
      method: "PUT",
      headers: { authorization: `Bearer ${opts.accessToken}`, "content-type": "application/pdf" },
      body: opts.bytes,
      signal: AbortSignal.timeout(opts.timeoutMs ?? 25000),
    });
    if (!putRes.ok) return { ok: false, reason: `LinkedIn document upload PUT returned ${putRes.status}` };
    return { ok: true, documentUrn };
  } catch (e) {
    return { ok: false, reason: `LinkedIn document upload failed: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/**
 * Extracts a LinkedIn post URN (`urn:li:activity:...`, `urn:li:ugcPost:...`, or
 * `urn:li:share:...`) from a LinkedIn post URL or raw URN string.
 */
export function parseLinkedInPostUrn(urlOrUrn: string): string | null {
  const trimmed = urlOrUrn.trim();
  if (!trimmed) return null;
  const decoded = (() => {
    try {
      return decodeURIComponent(trimmed);
    } catch {
      return trimmed;
    }
  })();
  const direct = decoded.match(/urn:li:(activity|ugcPost|share):\d{10,25}/i);
  if (direct) {
    const [, kind, id] = direct[0].match(/urn:li:(activity|ugcPost|share):(\d+)/i)!;
    const canonKind = kind.toLowerCase() === "ugcpost" ? "ugcPost" : kind.toLowerCase();
    return `urn:li:${canonKind}:${id}`;
  }
  const activity = decoded.match(/activity-(\d{15,22})/);
  if (activity) return `urn:li:activity:${activity[1]}`;
  return null;
}

/**
 * Posts a comment as `actorUrn` on `postUrn` via `POST /rest/socialActions/{urn}/comments`.
 */
export async function createComment(
  opts: { accessToken: string; apiVersion: string; actorUrn: string; postUrn: string; text: string; timeoutMs?: number },
  fetchImpl: FetchLike = fetch,
): Promise<{ ok: true; commentUrn: string | null } | { ok: false; status: number | null; reason: string }> {
  try {
    const res = await fetchImpl(`${SOCIAL_ACTIONS_URL}/${encodeURIComponent(opts.postUrn)}/comments`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${opts.accessToken}`,
        "content-type": "application/json",
        "LinkedIn-Version": opts.apiVersion,
        "X-Restli-Protocol-Version": "2.0.0",
      },
      body: JSON.stringify({
        actor: opts.actorUrn,
        object: opts.postUrn,
        message: { text: opts.text },
      }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 15000),
    });
    const body = await res.text().catch(() => "");
    if (res.status === 201 || res.ok) {
      return { ok: true, commentUrn: res.headers.get("x-restli-id") ?? res.headers.get("x-linkedin-id") ?? null };
    }
    return { ok: false, status: res.status, reason: `LinkedIn comments ${res.status}: ${body.slice(0, 300)}` };
  } catch (e) {
    return { ok: false, status: null, reason: `LinkedIn comment failed: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/**
 * Creates a post. Classifies failures so the caller never blindly retries a
 * request that may already have succeeded (LinkedIn offers no idempotency key):
 * - 429 / 409 / connection refused → retryable (request was not applied)
 * - 400 / 401 / 403 / 422 → permanent (fix config/content, then re-approve)
 * - 5xx / timeouts / unreadable responses → ambiguous (post MAY exist; human must check)
 */
async function postToLinkedIn(
  opts: { accessToken: string; apiVersion: string; timeoutMs?: number },
  payload: Record<string, unknown>,
  fetchImpl: FetchLike = fetch,
): Promise<CreatePostOutcome> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 20000);
  let res: Response;
  try {
    res = await fetchImpl(POSTS_URL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${opts.accessToken}`,
        "content-type": "application/json",
        "LinkedIn-Version": opts.apiVersion,
        "X-Restli-Protocol-Version": "2.0.0",
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } catch (e) {
    const err = e as { name?: string; cause?: { code?: string }; message?: string };
    const code = err.cause?.code ?? "";
    if (["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ECONNRESET_BEFORE_SEND"].includes(code)) {
      return { kind: "retryable", status: null, error: `Network error before request was sent (${code})` };
    }
    return { kind: "ambiguous", status: null, error: err.name === "AbortError" ? "Request timed out — the post may or may not have been created" : `Network error: ${err.message ?? String(e)}` };
  } finally {
    clearTimeout(timer);
  }

  const body = await res.text().catch(() => "");
  if (res.status === 201) {
    const urn = res.headers.get("x-restli-id") ?? res.headers.get("x-linkedin-id");
    if (!urn) return { kind: "ambiguous", status: 201, error: "LinkedIn returned 201 without a post id header" };
    return { kind: "success", postUrn: urn, status: 201 };
  }
  const msg = `LinkedIn ${res.status}: ${body.slice(0, 500)}`;
  if (res.status === 429 || res.status === 409) {
    const ra = Number(res.headers.get("retry-after"));
    return { kind: "retryable", status: res.status, error: msg, retryAfterSec: Number.isFinite(ra) && ra > 0 ? ra : undefined };
  }
  if (res.status >= 500) return { kind: "ambiguous", status: res.status, error: msg };
  return { kind: "permanent", status: res.status, error: msg };
}

export async function createPost(
  opts: { accessToken: string; apiVersion: string; authorUrn: string; commentary: string; media?: PostMedia; timeoutMs?: number },
  fetchImpl: FetchLike = fetch,
): Promise<CreatePostOutcome> {
  return postToLinkedIn(opts, buildPostPayload(opts.authorUrn, opts.commentary, opts.media), fetchImpl);
}

/**
 * Natively reshares (reposts) an existing LinkedIn post URN via `POST /rest/posts`
 * with `reshareContext: { parent }`. Defaults to empty `commentary` (`""`) for an
 * instant repost without thoughts.
 */
export async function resharePost(
  opts: { accessToken: string; apiVersion: string; authorUrn: string; parentUrn: string; commentary?: string; timeoutMs?: number },
  fetchImpl: FetchLike = fetch,
): Promise<CreatePostOutcome> {
  return postToLinkedIn(opts, buildResharePayload(opts.authorUrn, opts.parentUrn, opts.commentary ?? ""), fetchImpl);
}

/** Public URL for a post URN (feed/update/{urn} is LinkedIn's canonical permalink form). */
export function postUrlFromUrn(urn: string): string {
  return `https://www.linkedin.com/feed/update/${urn}/`;
}

export type AnalyticsMetric = "IMPRESSION" | "MEMBERS_REACHED" | "RESHARE" | "REACTION" | "COMMENT" | "PROFILE_VIEW_FROM_CONTENT";

/** Single-post lifetime totals via memberCreatorPostAnalytics (entity finder). */
export async function getPostMetric(
  opts: { accessToken: string; apiVersion: string; postUrn: string; metric: AnalyticsMetric },
  fetchImpl: FetchLike = fetch,
): Promise<number | null> {
  const kind = opts.postUrn.startsWith("urn:li:ugcPost:") ? "ugc" : "share";
  const entity = `(${kind}:${encodeURIComponent(opts.postUrn)})`;
  const url = `${ANALYTICS_URL}?q=entity&entity=${entity}&queryType=${opts.metric}&aggregation=TOTAL`;
  const res = await fetchImpl(url, {
    headers: {
      authorization: `Bearer ${opts.accessToken}`,
      "LinkedIn-Version": opts.apiVersion,
      "X-Restli-Protocol-Version": "2.0.0",
    },
  });
  const text = await res.text();
  if (res.status === 403) throw new Error("Analytics access denied — r_member_postAnalytics not granted");
  if (!res.ok) throw new Error(`LinkedIn analytics ${res.status}: ${text.slice(0, 300)}`);
  const data = JSON.parse(text) as { elements?: { count?: number }[] };
  if (!data.elements?.length) return null;
  return data.elements.reduce((acc, e) => acc + (typeof e.count === "number" ? e.count : 0), 0);
}
