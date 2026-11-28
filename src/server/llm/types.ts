import type { z } from "zod";

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface CompletionRequest {
  system: string;
  messages: ChatMessage[];
  /** Ask the provider for a JSON object response where supported. */
  json?: boolean;
  temperature?: number;
  maxTokens?: number;
  /** Which configured model to use. */
  purpose?: "default" | "writer" | "evaluator";
}

export interface CompletionResult {
  text: string;
  model: string;
  provider: string;
}

/** The single seam every AI-powered service depends on. Swappable in tests. */
export interface LlmClient {
  complete(req: CompletionRequest): Promise<CompletionResult>;
  completeJson<T>(req: CompletionRequest, schema: z.ZodType<T>): Promise<{ data: T; model: string }>;
}

export class LlmError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
    public readonly retryable = false,
  ) {
    super(message);
    this.name = "LlmError";
  }
}
