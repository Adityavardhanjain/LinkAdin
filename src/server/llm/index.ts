import "server-only";
import { getLlmConfig, type LlmConfig } from "@/lib/env";
import { fetchWithTimeout } from "@/lib/http";
import { withJson } from "./json";
import { LlmError, type CompletionRequest, type CompletionResult, type LlmClient } from "./types";

function pickModel(cfg: LlmConfig, purpose: CompletionRequest["purpose"]): string {
  if (purpose === "writer") return cfg.writerModel;
  if (purpose === "evaluator") return cfg.evaluatorModel;
  return cfg.model;
}

async function postJson(url: string, headers: Record<string, string>, body: unknown, timeoutMs: number, maxAttempts = 3) {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let res: Response;
    try {
      res = await fetchWithTimeout(url, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
        timeoutMs,
      });
    } catch (e) {
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, attempt * 2000));
        continue;
      }
      throw new LlmError(`LLM request failed: ${e instanceof Error ? e.message : String(e)}`, undefined, true);
    }
    const text = await res.text();
    if (!res.ok) {
      const isDailyQuota = res.status === 429 && /requests per day|free_tier_requests/i.test(text);
      const retryable = !isDailyQuota && (res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504);
      if (retryable && attempt < maxAttempts) {
        const retryAfter = Number(res.headers.get("retry-after"));
        const delayMs = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(15000, retryAfter * 1000) : attempt * 2500;
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      // Never echo request headers (API key) — only the provider's error body.
      throw new LlmError(`LLM provider returned ${res.status}: ${text.slice(0, 600)}`, res.status, res.status === 429 || res.status >= 500);
    }
    try {
      return JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new LlmError("LLM provider returned non-JSON response");
    }
  }
  throw new LlmError("LLM request exhausted retries", undefined, true);
}

async function openAiComplete(cfg: LlmConfig, req: CompletionRequest): Promise<CompletionResult> {
  const model = pickModel(cfg, req.purpose);
  const base = (cfg.provider === "openai" ? "https://api.openai.com/v1" : cfg.baseUrl!).replace(/\/$/, "");
  const body: Record<string, unknown> = {
    model,
    messages: [{ role: "system", content: req.system }, ...req.messages],
  };
  if (req.maxTokens) body.max_completion_tokens = req.maxTokens;
  if (cfg.supportsTemperature && req.temperature !== undefined) body.temperature = req.temperature;
  if (req.json) body.response_format = { type: "json_object" };
  const headers: Record<string, string> = cfg.apiKey ? { authorization: `Bearer ${cfg.apiKey}` } : {};
  const data = await postJson(`${base}/chat/completions`, headers, body, cfg.timeoutMs);
  const choices = data.choices as { message?: { content?: string } }[] | undefined;
  const text = choices?.[0]?.message?.content;
  if (typeof text !== "string" || !text.trim()) throw new LlmError("Empty completion from provider");
  return { text, model, provider: cfg.provider };
}

async function anthropicComplete(cfg: LlmConfig, req: CompletionRequest): Promise<CompletionResult> {
  const model = pickModel(cfg, req.purpose);
  const body: Record<string, unknown> = {
    model,
    max_tokens: req.maxTokens ?? 4096,
    system: req.json ? `${req.system}\n\nRespond with a single valid JSON object and nothing else.` : req.system,
    messages: req.messages,
  };
  if (cfg.supportsTemperature && req.temperature !== undefined) body.temperature = req.temperature;
  const data = await postJson(
    "https://api.anthropic.com/v1/messages",
    { "x-api-key": cfg.apiKey, "anthropic-version": "2023-06-01" },
    body,
    cfg.timeoutMs,
  );
  const content = data.content as { type: string; text?: string }[] | undefined;
  const text = content?.filter((c) => c.type === "text").map((c) => c.text ?? "").join("");
  if (!text?.trim()) throw new LlmError("Empty completion from provider");
  return { text, model, provider: cfg.provider };
}

const GEMINI_FALLBACK_MODELS = [
  "gemini-3-flash-preview",
  "gemini-3.5-flash-lite",
  "gemini-flash-lite-latest",
  "gemini-3.7-flash",
  "gemini-3.6-flash",
];

/**
 * Resolves the ordered list of Gemini models to attempt for a request.
 * Writer calls (`purpose === "writer"`) NEVER silently fail over to a weaker
 * Flash/Lite model: if the configured writer model is unavailable, fail loudly
 * rather than silently downgrading prose quality.
 */
export function resolveGeminiCandidateModels(preferred: string, purpose: CompletionRequest["purpose"]): string[] {
  if (purpose === "writer") return [preferred];
  return [preferred, ...GEMINI_FALLBACK_MODELS.filter((m) => m !== preferred)];
}

async function geminiComplete(cfg: LlmConfig, req: CompletionRequest): Promise<CompletionResult> {
  const preferred = pickModel(cfg, req.purpose);
  const modelsToTry = resolveGeminiCandidateModels(preferred, req.purpose);

  const generationConfig: Record<string, unknown> = {};
  // Gemini 2.5/3 thinking models count internal thought tokens toward maxOutputTokens;
  // allocate generous headroom so structured JSON responses never truncate mid-object.
  if (req.maxTokens) generationConfig.maxOutputTokens = Math.max(req.maxTokens * 3, 8192);
  if (cfg.supportsTemperature && req.temperature !== undefined) generationConfig.temperature = req.temperature;
  if (req.json) generationConfig.responseMimeType = "application/json";
  const body = {
    systemInstruction: { parts: [{ text: req.system }] },
    contents: req.messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
    generationConfig,
  };

  let lastErr: unknown;
  for (let idx = 0; idx < modelsToTry.length; idx++) {
    const model = modelsToTry[idx];
    const perModelTimeout = idx === 0 ? cfg.timeoutMs : Math.min(cfg.timeoutMs, 20_000);
    const perModelAttempts = idx === 0 ? 2 : 1;
    try {
      const data = await postJson(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        { "x-goog-api-key": cfg.apiKey },
        body,
        perModelTimeout,
        perModelAttempts,
      );
      const candidates = data.candidates as { content?: { parts?: { text?: string; thought?: boolean }[] } }[] | undefined;
      const text = candidates?.[0]?.content?.parts
        ?.filter((p) => !p.thought)
        .map((p) => p.text ?? "")
        .join("");
      if (!text?.trim()) throw new LlmError(`Empty completion from Gemini model ${model}`, undefined, true);
      return { text, model, provider: cfg.provider };
    } catch (e) {
      lastErr = e;
      const status = e instanceof LlmError ? e.status : undefined;
      const canFailover =
        (e instanceof LlmError && e.retryable) || status === 429 || status === 503 || status === 502 || status === 504 || status === 404;
      if (!canFailover) throw e;
      console.warn(`[llm:gemini] model ${model} unavailable (${status ?? "retryable"}), failing over to next Gemini Flash bucket`);
    }
  }
  throw lastErr instanceof Error ? lastErr : new LlmError("All Gemini fallback models failed", undefined, true);
}

let cached: LlmClient | null = null;

/** Returns the configured LLM client. Throws ConfigError if not configured. */
export function getLlm(): LlmClient {
  if (cached) return cached;
  const cfg = getLlmConfig();
  const impl =
    cfg.provider === "anthropic" ? anthropicComplete : cfg.provider === "gemini" ? geminiComplete : openAiComplete;
  cached = withJson((req) => impl(cfg, req));
  return cached;
}
