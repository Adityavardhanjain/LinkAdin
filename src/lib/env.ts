import "server-only";
import { z } from "zod";

/**
 * Server-side configuration. Values are read lazily so that `next build` works
 * without secrets, and each integration can report "not configured" instead of
 * crashing the whole app.
 */

const nonEmpty = z.string().trim().min(1);

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

function read(name: string): string | undefined {
  const v = process.env[name];
  return v && v.trim() !== "" ? v.trim() : undefined;
}

function required(name: string): string {
  const v = read(name);
  if (!v) throw new ConfigError(`Missing required environment variable ${name}`);
  return v;
}

export const env = {
  appUrl: () => read("APP_URL") ?? "http://localhost:3000",

  supabaseUrl: () => required("NEXT_PUBLIC_SUPABASE_URL"),
  supabaseAnonKey: () => required("NEXT_PUBLIC_SUPABASE_ANON_KEY"),
  supabaseServiceRoleKey: () => required("SUPABASE_SERVICE_ROLE_KEY"),

  ownerUserId: () => {
    const id = required("OWNER_USER_ID");
    if (!z.uuid().safeParse(id).success) throw new ConfigError("OWNER_USER_ID must be a UUID");
    return id;
  },
  allowedEmails: () =>
    (read("ALLOWED_EMAILS") ?? "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),

  tokenEncryptionKey: () => required("TOKEN_ENCRYPTION_KEY"),
  automationSecret: () => required("AUTOMATION_API_SECRET"),

  githubToken: () => read("GITHUB_TOKEN"),
  githubProjectUsername: () => read("GITHUB_PROJECT_USERNAME") ?? "Adityavardhanjain",
  githubProjectRepos: () =>
    (read("GITHUB_PROJECT_REPOS") ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  publishMinute: () => {
    const raw = read("PUBLISH_MINUTE");
    if (!raw) return 0;
    const n = Number(raw);
    return Number.isInteger(n) && n >= 0 && n <= 59 ? n : 0;
  },
  firstCommentEnabled: () => read("LINKEDIN_FIRST_COMMENT")?.toLowerCase() === "on",
  researchUserAgent: () =>
    read("RESEARCH_USER_AGENT") ?? "LinkedInIntelligenceAgent/0.1 (personal research tool)",
};

const llmProvider = z.enum(["openai", "anthropic", "gemini", "openai_compatible"]);
export type LlmProviderName = z.infer<typeof llmProvider>;

export interface LlmConfig {
  provider: LlmProviderName;
  apiKey: string;
  model: string;
  /**
   * Model used for prose drafting (`purpose: "writer"`).
   * Should be a stronger writing model than `evaluatorModel`, and distinct from
   * `evaluatorModel` so editorial QA is not the writer grading its own output.
   */
  writerModel: string;
  /**
   * Model used for editorial QA & fact-checking (`purpose: "evaluator"`).
   * Should differ from `writerModel` for independent evaluation.
   */
  evaluatorModel: string;
  baseUrl?: string;
  supportsTemperature: boolean;
  timeoutMs: number;
}

let warnedIdenticalRoleModels = false;

export function getLlmRoleWarnings(cfg?: Pick<LlmConfig, "writerModel" | "evaluatorModel">): string[] {
  let target = cfg;
  if (!target) {
    try {
      target = getLlmConfig();
    } catch {
      return [];
    }
  }
  const warnings: string[] = [];
  if (target.writerModel.trim().toLowerCase() === target.evaluatorModel.trim().toLowerCase()) {
    warnings.push(
      "LLM_MODEL_WRITER and LLM_MODEL_EVALUATOR resolve to the same model. Configure a stronger model for LLM_MODEL_WRITER and a distinct model for LLM_MODEL_EVALUATOR so editorial QA is independent.",
    );
  }
  return warnings;
}

export function getLlmConfig(): LlmConfig {
  const provider = llmProvider.safeParse(read("LLM_PROVIDER"));
  if (!provider.success) {
    throw new ConfigError("LLM_PROVIDER must be one of openai | anthropic | gemini | openai_compatible");
  }
  const model = required("LLM_MODEL");
  const baseUrl = read("LLM_BASE_URL");
  if (provider.data === "openai_compatible" && !baseUrl) {
    throw new ConfigError("LLM_BASE_URL is required when LLM_PROVIDER=openai_compatible");
  }
  // Local OpenAI-compatible servers (e.g. Ollama) may not need a key.
  const apiKey = provider.data === "openai_compatible" ? read("LLM_API_KEY") ?? "" : required("LLM_API_KEY");
  const writerModel = read("LLM_MODEL_WRITER") ?? model;
  const evaluatorModel = read("LLM_MODEL_EVALUATOR") ?? model;
  const cfg: LlmConfig = {
    provider: provider.data,
    apiKey,
    model,
    writerModel,
    evaluatorModel,
    baseUrl,
    supportsTemperature: (read("LLM_SUPPORTS_TEMPERATURE") ?? "true") !== "false",
    timeoutMs: Number(read("LLM_TIMEOUT_MS") ?? 90000) || 90000,
  };
  if (!warnedIdenticalRoleModels && writerModel.trim().toLowerCase() === evaluatorModel.trim().toLowerCase()) {
    warnedIdenticalRoleModels = true;
    console.warn(`[config:llm] ${getLlmRoleWarnings(cfg)[0]}`);
  }
  return cfg;
}

export function isLlmConfigured(): boolean {
  try {
    getLlmConfig();
    return true;
  } catch {
    return false;
  }
}

export interface LinkedInConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  scopes: string[];
  apiVersion: string;
  analyticsEnabled: boolean;
}

export function getLinkedInConfig(): LinkedInConfig {
  const apiVersion = read("LINKEDIN_API_VERSION") ?? "";
  if (!/^\d{6}$/.test(apiVersion)) {
    throw new ConfigError("LINKEDIN_API_VERSION must be set in YYYYMM format (see LinkedIn versioning docs)");
  }
  return {
    clientId: nonEmpty.parse(required("LINKEDIN_CLIENT_ID")),
    clientSecret: required("LINKEDIN_CLIENT_SECRET"),
    redirectUri: required("LINKEDIN_REDIRECT_URI"),
    scopes: (read("LINKEDIN_SCOPES") ?? "openid profile w_member_social").split(/\s+/).filter(Boolean),
    apiVersion,
    analyticsEnabled: read("LINKEDIN_ENABLE_POST_ANALYTICS") === "true",
  };
}

export function isLinkedInConfigured(): boolean {
  try {
    getLinkedInConfig();
    env.tokenEncryptionKey();
    return true;
  } catch {
    return false;
  }
}
