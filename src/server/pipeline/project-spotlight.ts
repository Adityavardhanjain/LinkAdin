import "server-only";
import { env } from "@/lib/env";
import { ymdInTz } from "@/lib/dates";
import {
  fetchRepoSpotlightMaterial,
  fetchUserProjectRepos,
  nextWednesdaySlot,
  selectNextProjectRepo,
  type CoveredProjectModule,
} from "@/server/services/research/github-projects";
import { loadPillars, loadPreferences, RunLogger, type PipelineCtx } from "./context";
import { approveDraft, scheduleDraft } from "./editorial";
import { generateDraft } from "./generate";

function pickVerbatimSnippet(text: string, fallback: string): string {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length >= 25 && l.length <= 220 && !l.startsWith("import ") && !l.startsWith("```") && !l.startsWith("<"));
  return lines[0] ?? fallback;
}

/**
 * Weekly GitHub Project Deep-Dive pipeline:
 * Picks one of the author's own public GitHub repositories and one concrete source module
 * that hasn't been covered yet, builds a code-grounded dossier, drafts a first-person
 * `project_update` post explaining one real engineering concept/decision, and schedules it
 * for the upcoming Wednesday 10:00 AM IST slot.
 */
export async function runWeeklyProjectSpotlight(ctx: PipelineCtx) {
  const run = await RunLogger.start(ctx, "generate");
  const prefs = await loadPreferences(ctx);
  const now = new Date();
  const wedSlot = nextWednesdaySlot(now, prefs.timezone, prefs.default_publish_hour, env.publishMinute());
  const wedYmd = ymdInTz(wedSlot, prefs.timezone);

  // Idempotency guard: if a project spotlight draft is already scheduled for this upcoming Wednesday, skip.
  const { data: existingSchedules } = await ctx.db
    .from("publishing_schedule")
    .select("id, scheduled_for, draft:drafts(id, format, generation_meta)")
    .eq("user_id", ctx.userId)
    .in("status", ["scheduled", "publishing"]);

  const wedAlreadyHasProject = (existingSchedules ?? []).some((s) => {
    const dr = (Array.isArray(s.draft) ? s.draft[0] : s.draft) as {
      format?: string;
      generation_meta?: { project_spotlight?: unknown } | null;
    } | null;
    const isSpotlight = dr?.format === "project_update" || Boolean(dr?.generation_meta?.project_spotlight);
    return isSpotlight && ymdInTz(new Date(s.scheduled_for as string), prefs.timezone) === wedYmd;
  });
  if (wedAlreadyHasProject) {
    return run.finish({
      mode: "project_spotlight",
      skipped: true,
      reason: `Wednesday ${wedYmd} already has a scheduled project spotlight`,
    });
  }

  // Load previously covered (repo, modulePath) pairs from past project spotlight drafts.
  const { data: pastProjects } = await ctx.db
    .from("drafts")
    .select("created_at, generation_meta")
    .eq("user_id", ctx.userId)
    .not("generation_meta->project_spotlight", "is", null)
    .order("created_at", { ascending: false })
    .limit(100);

  const covered: CoveredProjectModule[] = [];
  for (const d of pastProjects ?? []) {
    const ps = ((d.generation_meta as Record<string, unknown> | null)?.project_spotlight as
      | { repo?: string; module_path?: string }
      | undefined);
    if (ps?.repo && ps?.module_path) {
      covered.push({
        repo: ps.repo,
        modulePath: ps.module_path,
        createdAt: String(d.created_at ?? ""),
      });
    }
  }

  const username = env.githubProjectUsername();
  const allowlist = env.githubProjectRepos();
  const repos = await fetchUserProjectRepos(username, { token: env.githubToken() });
  const repo = selectNextProjectRepo(repos, covered, allowlist);
  if (!repo) {
    return run.finish({ mode: "project_spotlight", skipped: true, reason: "No eligible public GitHub repositories found" });
  }

  const coveredForRepo = covered
    .filter((c) => c.repo.toLowerCase() === repo.fullName.toLowerCase())
    .map((c) => c.modulePath);
  const material = await fetchRepoSpotlightMaterial(repo, coveredForRepo, { token: env.githubToken() });
  if (!material) {
    return run.finish({
      mode: "project_spotlight",
      skipped: true,
      reason: `Could not load a source module from ${repo.fullName}`,
    });
  }

  const pillars = await loadPillars(ctx);
  const engPillar =
    pillars.find((p) => /engineering|building|computer science|ai/i.test(p.name)) ?? pillars[0] ?? null;

  const moduleShortName = material.module.path.split("/").slice(-2).join("/");
  const topicTitle = `Inside ${repo.name}: ${moduleShortName}`;
  const canonicalUrl = `${material.module.blobUrl}#spotlight-${wedYmd}`;
  const userNotes = [
    `I built the open-source project ${repo.name} (${repo.htmlUrl}).`,
    repo.description ? `Project overview: ${repo.description}` : "",
    `Focus this post on ONE concrete engineering concept, design trade-off, or module from ${material.module.path} in ${repo.name}.`,
    `Write in first person ("When I built...", "In ${repo.name}, I designed...") grounded strictly in the verified code and README excerpts below — never invent metrics or benchmarks not present in the code.`,
  ]
    .filter(Boolean)
    .join(" ");

  const { data: existingTopic } = await ctx.db
    .from("topics")
    .select("id")
    .eq("user_id", ctx.userId)
    .eq("canonical_url", canonicalUrl)
    .maybeSingle();

  let topicId: string;
  if (existingTopic?.id) {
    topicId = String(existingTopic.id);
    await ctx.db
      .from("topics")
      .update({ title: topicTitle, user_notes: userNotes, status: "dossier_ready", eligible: true })
      .eq("id", topicId);
  } else {
    const { data: topicRow, error: topicErr } = await ctx.db
      .from("topics")
      .insert({
        user_id: ctx.userId,
        title: topicTitle,
        url: material.module.blobUrl,
        canonical_url: canonicalUrl,
        source_name: `GitHub · ${repo.fullName}`,
        summary: repo.description || `Engineering deep-dive into ${material.module.path} from ${repo.name}.`,
        pillar_id: engPillar?.id ?? null,
        status: "dossier_ready",
        eligible: true,
        total_score: 95,
        published_at: now.toISOString(),
        user_notes: userNotes,
      })
      .select("id")
      .single();
    if (topicErr || !topicRow) throw new Error(`Create spotlight topic failed: ${topicErr?.message ?? "no row"}`);
    topicId = String(topicRow.id);
  }

  const codeQuote = pickVerbatimSnippet(material.module.codeExcerpt, `Source module: ${material.module.path}`);
  const readmeQuote = material.readmeExcerpt
    ? pickVerbatimSnippet(material.readmeExcerpt, repo.description || repo.name)
    : repo.description || repo.name;

  const combinedSourceText = [
    `REPOSITORY: ${repo.fullName} (${repo.language ?? "TypeScript"}, ${repo.stars} stars)`,
    `DESCRIPTION: ${repo.description}`,
    material.recentCommits.length ? `RECENT COMMITS:\n- ${material.recentCommits.join("\n- ")}` : "",
    material.readmeExcerpt ? `README EXCERPT:\n${material.readmeExcerpt}` : "",
    `MODULE (${material.module.path}):\n${material.module.codeExcerpt}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  const { data: dossierRow, error: dosErr } = await ctx.db
    .from("research_dossiers")
    .insert({
      user_id: ctx.userId,
      topic_id: topicId,
      status: "ready",
      whats_new: `Architecture and implementation breakdown of ${material.module.path} in ${repo.name}, the author's open-source ${repo.language ?? "software"} project.`,
      selection_reasoning: `Weekly GitHub project deep-dive into ${repo.fullName} (${material.module.path}), rotating across the author's public repositories.`,
      key_findings: [
        {
          finding: `${repo.name} implements ${material.module.path} as part of its core architecture.`,
          source_id: "S1",
          quote: codeQuote,
          quote_verified: true,
        },
        {
          finding: `${repo.name}: ${repo.description || readmeQuote}`,
          source_id: "S2",
          quote: readmeQuote,
          quote_verified: true,
        },
      ],
      limitations: [
        "Stick strictly to design decisions and mechanics visible in the fetched code and README; do not invent runtime benchmarks.",
      ],
      counterarguments: [],
      implications: [
        `Concrete engineering trade-off from ${repo.name} (${material.module.path}) that other engineers can inspect directly on GitHub.`,
      ],
      claims_requiring_attention: [],
      sources: [
        {
          id: "S1",
          title: `${repo.name} — ${material.module.path}`,
          url: material.module.blobUrl,
          kind: "primary",
          origin: "github",
          fetched: true,
          published_at: repo.pushedAt,
          excerpt: combinedSourceText.slice(0, 8000),
        },
        {
          id: "S2",
          title: `${repo.fullName} README`,
          url: repo.htmlUrl,
          kind: "primary",
          origin: "github",
          fetched: true,
          published_at: repo.pushedAt,
          excerpt: material.readmeExcerpt.slice(0, 4500) || repo.description || repo.name,
        },
      ],
      research_quality: 92,
      evidence_stats: {
        primary_source_retrieved: true,
        independent_sources_count: 1,
        verified_evidence_count: 2,
      },
    })
    .select("id")
    .single();
  if (dosErr || !dossierRow) throw new Error(`Create spotlight dossier failed: ${dosErr?.message ?? "no row"}`);

  const gen = await generateDraft(ctx, topicId, {
    format: "project_update",
    manual: true,
    autoRevise: true,
    instruction: `Write a crisp, engaging first-person engineering deep dive about ONE specific concept, module, or design choice I built in ${repo.name} (focusing on ${material.module.path}). Explain the real problem I hit, how this module solves it, and the trade-off. Keep it grounded strictly in the code and README.`,
  });

  // Tag the draft with project_spotlight metadata so future weeks rotate cleanly across repos & modules.
  const { data: createdDraft } = await ctx.db
    .from("drafts")
    .select("generation_meta")
    .eq("id", gen.draftId)
    .single();
  const prevMeta = ((createdDraft?.generation_meta as Record<string, unknown> | null) ?? {});
  await ctx.db
    .from("drafts")
    .update({
      generation_meta: {
        ...prevMeta,
        project_spotlight: {
          repo: repo.fullName,
          module_path: material.module.path,
          blob_url: material.module.blobUrl,
          scheduled_for_wednesday: wedYmd,
        },
      },
    })
    .eq("id", gen.draftId);

  let scheduledFor: string | null = null;
  if (!prefs.require_human_approval) {
    await approveDraft(ctx, gen.draftId, { acknowledgeQa: !gen.passed });
    // Explicitly pin this weekly project deep-dive to the upcoming Wednesday 10:00 AM IST slot.
    await scheduleDraft(ctx, gen.draftId, wedSlot);
    scheduledFor = wedSlot.toISOString();
  }

  return run.finish({
    mode: "project_spotlight",
    repo: repo.fullName,
    modulePath: material.module.path,
    draftId: gen.draftId,
    qaPassed: gen.passed,
    scheduledFor,
  });
}
