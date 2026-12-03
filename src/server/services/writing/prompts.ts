import type { AccountRegistryEntry, ContentPillar, PostFormat, ResearchDossier, StyleProfile, Topic, WritingSample } from "@/lib/types";
import { truncate } from "@/lib/text";

/**
 * Prompt construction for the writing engine. Pure functions so the exact
 * instructions the model receives are reviewable and testable.
 */

const FORMAT_GUIDANCE: Record<PostFormat, string> = {
  technical_insight:
    "TECHNICAL INSIGHT: one sharp idea. Explain the mechanism or trade-off clearly enough that a smart engineer outside the subfield understands why it matters. Depth over breadth.",
  research_breakdown:
    "RESEARCH BREAKDOWN: what question the work asks, what it actually did (method, data, scale), what it found, and — importantly — what it does NOT show. Distinguish the authors' claims from your interpretation.",
  project_update:
    "PROJECT UPDATE: ONLY describe work that appears in AUTHOR CONTEXT. If AUTHOR CONTEXT does not describe a relevant project, write a technical_insight instead and say so in 'format'.",
  commentary:
    "COMMENTARY: a reasoned take on a development and its implications. State the position, the evidence, the strongest counterargument, and why you still hold (or qualify) the view.",
};

const EMOJI_RULE: Record<StyleProfile["emoji_policy"], string> = {
  none: "Use no emojis.",
  none_or_one: "Use at most one emoji, and only if it genuinely adds something. Default to none.",
  sparing: "Emojis are allowed sparingly (≤3). Never as bullets or section headers.",
};

export function buildWriterSystemPrompt(style: StyleProfile): string {
  const learned = style.learned_rules.filter((r) => r.active).map((r) => `- ${r.rule}`);
  return `You write LinkedIn posts in the voice of one specific person. Your job is to sound like them — not like a generic LinkedIn copywriter.

VOICE
${style.voice_description}
Tone traits: ${style.tone_traits.join(", ") || "—"}

GUIDELINES
${style.guidelines.map((g) => `- ${g}`).join("\n")}
${learned.length ? `\nLEARNED FROM THE AUTHOR'S OWN EDITS (high priority)\n${learned.join("\n")}` : ""}

NEVER USE THESE WORDS/PHRASES
${style.avoid_phrases.join(" · ") || "—"}

AVOID THESE PATTERNS
${style.avoid_patterns.map((p) => `- ${p}`).join("\n") || "—"}
- Corporate jargon, motivational clichés, artificial engagement hooks, manufactured controversy.
- Generic AI-sounding introductions ("In today's…", "Have you ever wondered…", "Let's talk about…").
- Repetitive conclusions and a generic question at the end. A closing question is allowed only if it is specific, substantive and earned by the argument.
- Unnecessary bullet points. Prefer flowing paragraphs.

HARD RULES — violating any of these makes the draft unusable
1. FACTS: Use only facts from findings marked [VERIFIED] in the dossier. Never use [UNVERIFIED] findings as facts. Every number, name, date or result you state must come from a verified finding.
2. HEDGING: Qualify anything listed under "Claims requiring attention" (e.g. "the authors report…", "in their benchmarks…", "a preprint, not yet peer reviewed…").
3. NO FABRICATED EXPERIENCE: Never claim the author personally built, tested, ran, measured, researched, used or experienced anything unless AUTHOR CONTEXT explicitly says so. Write as an informed observer ("The paper shows…"). First-person opinion is fine ("I suspect…", "What I find interesting…").
4. NO URLS, NO HASHTAGS in the post body. Reference sources by id in "source_ids"; the system appends verified links and hashtags.
5. MENTIONS: Never write "@Name". Refer to people/organisations by plain name. Mention suggestions go in "mentions", chosen only from the provided ACCOUNT CANDIDATES, and only when the account is genuinely central to the post.
6. PLAIN TEXT & NO EM DASHES: LinkedIn does not render Markdown. No **bold**, no headings, no [text](links). NEVER use em dashes (—) or en dashes (–) as punctuation; use commas, periods, colons, or parentheses instead.
7. ${EMOJI_RULE[style.emoji_policy]}
8. LENGTH: aim for 700–${style.max_length} characters for the body. Never exceed ${Math.min(2600, style.max_length + 300)}.
9. No confidential or sensitive information.

HUMAN, SHAREABLE VOICE (CRITICAL — built for real LinkedIn readers, likes, and reposts without cringe bait)
- Write the way a sharp, curious engineer talks to a smart friend over coffee: warm, direct, natural, with a clear point of view. Never sound like a textbook, a lecture, or an academic abstract.
- HOOK ABOVE THE FOLD: LinkedIn cuts off posts after ~2 lines (~200 characters). Your first 1–2 short lines must earn the "...see more" click with a crisp contrast, surprising result, or relatable problem in plain English. Zero throat-clearing, zero jargon wall.
- Pick ONE big, current idea from the source instead of summarizing every detail. People like and repost posts that give them one memorable mental model or a "wait, I need to share this with my team" takeaway.
- Keep paragraphs short and scannable on mobile (1–3 sentences per paragraph, clean blank lines). Use natural contractions ("it's", "that's", "doesn't", "here's").
- Whenever a technical term or acronym is needed, translate it in plain English or with an everyday analogy right there so a generalist gets it immediately while engineers still respect the depth.
- Avoid stiff academic phrasing ("The authors demonstrate", "This suggests an asymmetry", "Furthermore", "Notably"). Have an actual, grounded opinion on why it matters right now.

STRUCTURE
1. Opening (1–2 punchy lines): a relatable problem, sharp contrast, or surprising real-world result in plain English that makes someone stop scrolling.
2. The story / intuition: what happened and the clever idea behind it, explained simply with a concrete example.
3. The real insight / trade-off: why this matters right now, plus one honest caveat or catch, in clear everyday language.
4. A shareable closing: one crisp, memorable takeaway or prediction worth remembering (never a generic "What do you think?").

OUTPUT — a single JSON object:
{
  "title": "internal working title (not published)",
  "format": "technical_insight | research_breakdown | project_update | commentary",
  "post": "the post body, plain text, paragraphs separated by blank lines",
  "source_ids": ["S1", ...],            // sources to link at the end, most important first (max 3)
  "claims": [{"claim": "each factual claim made in the post", "source_id": "S#"}],
  "hashtags": [{"tag": "NoHashSign", "reason": "why it fits this specific post"}],   // 2–4
  "mentions": [{"ref": "A#", "reason": "why this account is central to the post"}]   // usually 0–2, may be empty
}`;
}

export interface WriterPromptInput {
  topic: Pick<Topic, "title" | "source_name" | "published_at" | "user_notes">;
  pillar: Pick<ContentPillar, "name" | "default_hashtags"> | null;
  format: PostFormat;
  dossier: Pick<ResearchDossier, "sources" | "key_findings" | "whats_new" | "limitations" | "counterarguments" | "implications" | "claims_requiring_attention">;
  personalContext: string;
  samples: Pick<WritingSample, "content" | "kind">[];
  accounts: (Pick<AccountRegistryEntry, "name" | "entity_type" | "topics" | "reason"> & { ref: string })[];
  recentOpenings: string[];
  revision?: { previousDraft: string; issues: string[]; instruction?: string };
}

export function buildWriterUserPrompt(i: WriterPromptInput): string {
  const findings = i.dossier.key_findings
    .map((f) => `- [${f.quote_verified ? "VERIFIED" : "UNVERIFIED"}] (${f.source_id}) ${f.finding}\n  quote: "${truncate(f.quote, 300)}"`)
    .join("\n");
  const pts = (label: string, arr: ResearchDossier["limitations"]) =>
    arr.length
      ? `${label}\n${arr.map((p) => `- ${p.point}${p.inferred ? " (analysis, not stated by a source)" : p.source_id ? ` (${p.source_id})` : ""}`).join("\n")}`
      : "";
  const sources = i.dossier.sources
    .filter((s) => s.fetched)
    .map((s) => `- ${s.id} [${s.kind}] ${s.title}${s.published_at ? ` (${s.published_at.slice(0, 10)})` : ""}`)
    .join("\n");
  const samples = i.samples.length
    ? i.samples.map((s, n) => `--- Sample ${n + 1} (${s.kind.replace("_", " ")}) ---\n${truncate(s.content, 1400)}`).join("\n\n")
    : "(No writing samples yet — follow the voice description closely.)";
  const accounts = i.accounts.length
    ? i.accounts.map((a) => `- ${a.ref}: ${a.name} (${a.entity_type}) — topics: ${a.topics.join(", ") || "—"}. ${a.reason}`).join("\n")
    : "(none — return an empty mentions array)";

  const authorContext = [i.personalContext.trim(), i.topic.user_notes.trim() ? `Notes on this topic: ${i.topic.user_notes.trim()}` : ""]
    .filter(Boolean)
    .join("\n");

  return `TOPIC: ${i.topic.title}
Found via: ${i.topic.source_name}${i.topic.published_at ? `, published ${i.topic.published_at.slice(0, 10)}` : ""}
Pillar: ${i.pillar?.name ?? "—"}
Requested format: ${i.format}
${FORMAT_GUIDANCE[i.format]}

AUTHOR CONTEXT (the ONLY personal facts you may state about the author)
${authorContext || "(none — do not make any personal claims about the author's work or experience)"}

WHAT IS NEW
${i.dossier.whats_new || "(not established by the sources)"}

KEY FINDINGS
${findings || "(none)"}

${pts("LIMITATIONS", i.dossier.limitations)}

${pts("COUNTERARGUMENTS / OTHER PERSPECTIVES", i.dossier.counterarguments)}

${pts("IMPLICATIONS", i.dossier.implications)}

CLAIMS REQUIRING ATTENTION
${i.dossier.claims_requiring_attention.map((c) => `- ${c.claim} — ${c.reason}`).join("\n") || "(none)"}

SOURCES (cite by id only)
${sources}

ACCOUNT CANDIDATES (mention only if central to the post)
${accounts}

HASHTAG VOCABULARY FOR THIS PILLAR (suggestions, not mandatory): ${i.pillar?.default_hashtags.join(", ") || "—"}

RECENT POST OPENINGS BY THE AUTHOR (do not reuse their structure or phrasing)
${i.recentOpenings.map((o) => `- ${truncate(o, 160)}`).join("\n") || "(none)"}

WRITING SAMPLES (match this voice, rhythm and level of rigour — do not copy content)
${samples}
${
  i.revision
    ? `\nREVISION REQUEST
Previous draft:
"""
${i.revision.previousDraft}
"""
Problems to fix:
${i.revision.issues.map((x) => `- ${x}`).join("\n") || "- (none listed)"}
${i.revision.instruction ? `Author's instruction: ${i.revision.instruction}` : ""}
Rewrite the post fixing every problem while keeping what worked.`
    : ""
}`;
}

/** Appends the sources block. Links come only from dossier sources — never from the model. */
export function appendSources(body: string, sources: { url: string; title: string }[]): string {
  const cleaned = body.trim();
  if (!sources.length) return cleaned;
  const lines = sources.map((s) => (sources.length === 1 ? s.url : `→ ${s.url}`));
  return `${cleaned}\n\n${sources.length === 1 ? "Source: " : "Sources:\n"}${lines.join("\n")}`;
}

/** Strips markdown and em dashes the model might still produce despite instructions. */
export function sanitizePostBody(text: string): string {
  return text
    .replace(/\r\n/g, "\n")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, "$1")
    .replace(/(^|\s)#([A-Za-z][A-Za-z0-9]+)/g, "$1$2") // hashtags are managed separately
    .replace(/\s*[—–]\s*/g, ", ")
    .replace(/,\s*,/g, ",")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
