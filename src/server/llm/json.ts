import type { z } from "zod";
import { LlmError, type CompletionRequest, type CompletionResult, type LlmClient } from "./types";

/** Extract the first top-level JSON object from model output (tolerates code fences / prose). */
export function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced ? fenced[1] : text).trim();
  try {
    return JSON.parse(candidate);
  } catch {
    // fall through to brace scanning
  }
  const start = candidate.indexOf("{");
  if (start === -1) throw new LlmError("Model response did not contain JSON");
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < candidate.length; i++) {
    const ch = candidate[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) {
        return JSON.parse(candidate.slice(start, i + 1));
      }
    }
  }
  throw new LlmError("Model response contained unterminated JSON");
}

/**
 * Wraps a raw `complete` function with schema-validated JSON parsing and a single
 * repair round-trip. Validation failures never silently pass.
 */
export function withJson(complete: (req: CompletionRequest) => Promise<CompletionResult>): LlmClient {
  return {
    complete,
    async completeJson<T>(req: CompletionRequest, schema: z.ZodType<T>) {
      const first = await complete({ ...req, json: true });
      const attempt = (text: string) => {
        try {
          const parsed = schema.safeParse(extractJson(text));
          return parsed.success ? { ok: true as const, data: parsed.data } : { ok: false as const, error: parsed.error.message };
        } catch (e) {
          return { ok: false as const, error: e instanceof Error ? e.message : String(e) };
        }
      };
      const r1 = attempt(first.text);
      if (r1.ok) return { data: r1.data, model: first.model };

      const repair = await complete({
        ...req,
        json: true,
        messages: [
          ...req.messages,
          { role: "assistant", content: first.text.slice(0, 12000) },
          {
            role: "user",
            content: `Your previous response was not valid for the required JSON schema. Error: ${r1.error.slice(0, 1500)}\nReturn ONLY the corrected JSON object, with no commentary.`,
          },
        ],
      });
      const r2 = attempt(repair.text);
      if (r2.ok) return { data: r2.data, model: repair.model };
      throw new LlmError(`Model returned invalid JSON after repair: ${r2.error.slice(0, 500)}`);
    },
  };
}
