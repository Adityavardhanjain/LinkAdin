/**
 * Minimal HTTP helper with timeouts and typed errors. No retries here —
 * callers decide whether an operation is safe to retry.
 */

export class HttpError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly body: string,
    public readonly headers?: Headers,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export interface FetchOptions extends RequestInit {
  timeoutMs?: number;
}

export async function fetchWithTimeout(url: string, opts: FetchOptions = {}): Promise<Response> {
  const { timeoutMs = 15000, ...init } = opts;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal, cache: "no-store" });
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchText(url: string, opts: FetchOptions = {}): Promise<{ text: string; response: Response }> {
  const response = await fetchWithTimeout(url, opts);
  const text = await response.text();
  if (!response.ok) {
    throw new HttpError(`GET ${url} failed with ${response.status}`, response.status, text.slice(0, 2000), response.headers);
  }
  return { text, response };
}

export async function fetchJson<T>(url: string, opts: FetchOptions = {}): Promise<T> {
  const { text } = await fetchText(url, opts);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new HttpError(`Invalid JSON from ${url}`, 0, text.slice(0, 500));
  }
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}
