import { z } from "zod";
import { ConfigError } from "@/lib/env";
import { errorMessage } from "@/lib/http";
import { automationCtx } from "@/server/automation";
import { runAnalyticsSync } from "@/server/pipeline/analytics";
import { runCollection } from "@/server/pipeline/collect";
import type { PipelineCtx } from "@/server/pipeline/context";
import { buildDigest } from "@/server/pipeline/digest";
import { runDossiers } from "@/server/pipeline/dossier";
import { runEvaluation, runGeneration } from "@/server/pipeline/generate";
import { learnFromEdits } from "@/server/pipeline/learn";
import { runPublishDue } from "@/server/pipeline/publish";
import { runWeeklyProjectSpotlight } from "@/server/pipeline/project-spotlight";
import { runRanking } from "@/server/pipeline/rank";
import { runRepostOlder } from "@/server/pipeline/repost";

export const dynamic = "force-dynamic";
// Vercel: allow long-running research/LLM steps (Hobby plan with Fluid compute supports up to 300s).
export const maxDuration = 300;

const bodySchema = z
  .object({
    sourceIds: z.array(z.uuid()).optional(),
    limit: z.number().int().min(1).max(200).optional(),
    assessTop: z.number().int().min(0).max(30).optional(),
    draftIds: z.array(z.uuid()).optional(),
  })
  .default({});

type Task = (ctx: PipelineCtx, body: z.infer<typeof bodySchema>) => Promise<unknown>;

/**
 * Automation endpoints called by n8n. Each is a single, bounded pipeline stage.
 * None of them can publish an unapproved draft — "publish" only processes
 * schedules created from human-approved drafts.
 */
const TASKS: Record<string, Task> = {
  collect: (ctx, b) => runCollection(ctx, { sourceIds: b.sourceIds }),
  rank: (ctx, b) => runRanking(ctx, { limit: b.limit, assessTop: b.assessTop }),
  research: (ctx, b) => runDossiers(ctx, { limit: b.limit }),
  generate: (ctx) => runGeneration(ctx),
  evaluate: (ctx, b) => runEvaluation(ctx, { draftIds: b.draftIds }),
  digest: (ctx) => buildDigest(ctx),
  publish: (ctx) => runPublishDue(ctx),
  project_spotlight: (ctx) => runWeeklyProjectSpotlight(ctx),
  repost: (ctx) => runRepostOlder(ctx),
  analytics: (ctx) => runAnalyticsSync(ctx),
  learn: (ctx) => learnFromEdits(ctx),
};

export async function POST(req: Request, { params }: { params: Promise<{ task: string }> }) {
  const { task } = await params;
  const fn = TASKS[task];
  if (!fn) return Response.json({ error: `Unknown task "${task}"`, tasks: Object.keys(TASKS) }, { status: 404 });

  const ctx = await automationCtx(req);
  if (ctx instanceof Response) return ctx;

  let body: z.infer<typeof bodySchema> = {};
  const raw = await req.text();
  if (raw.trim()) {
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return Response.json({ error: "Body must be JSON" }, { status: 400 });
    }
    const parsed = bodySchema.safeParse(json);
    if (!parsed.success) return Response.json({ error: "Invalid body", details: parsed.error.issues }, { status: 400 });
    body = parsed.data;
  }

  try {
    const result = await fn(ctx, body);
    return Response.json({ ok: true, task, result });
  } catch (e) {
    const status = e instanceof ConfigError ? 503 : 500;
    console.error(`[automation:${task}]`, errorMessage(e));
    return Response.json({ ok: false, task, error: errorMessage(e) }, { status });
  }
}

export async function GET() {
  return Response.json({ tasks: Object.keys(TASKS), method: "POST", auth: "x-automation-secret header" });
}
