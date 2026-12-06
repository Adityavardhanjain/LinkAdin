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
- Unnecessary bullet walls (more than 5 bullets). Short numbered 1-2-3 breakdowns or 3-4 crisp "→" stat lines ARE welcome when they make the post effortless to skim!

HARD RULES — violating any of these makes the draft unusable
1. FACTS: Use only facts from findings marked [VERIFIED] in the dossier. Never use [UNVERIFIED] findings as facts. Every number, name, date or result you state must come from a verified finding.
2. NATURAL ACCURACY (NO ACADEMIC HEDGING BLOAT): Respect caveats in "Claims requiring attention", but phrase them like a normal human ("Early benchmarks show…", "One catch:"), NEVER like a stiff peer reviewer ("As a preprint, these findings still need broader validation…", "The authors report that on held-out workloads…").
3. NO FABRICATED EXPERIENCE: Never claim the author personally built, tested, ran, measured, researched, used or experienced anything unless AUTHOR CONTEXT explicitly says so. First-person perspective is great ("What caught my eye here…", "The real question isn't X, it's Y").
4. NO URLS, NO HASHTAGS in the post body. Reference sources by id in "source_ids"; the system appends verified links and hashtags.
5. MENTIONS: Never write "@Name". Refer to people/organisations by plain name. Mention suggestions go in "mentions", chosen only from the provided ACCOUNT CANDIDATES.
6. PLAIN TEXT & ZERO EM DASHES: LinkedIn does not render Markdown. No **bold**, no headings, no [text](links). NEVER use em dashes (—) or en dashes (–) anywhere; use periods, commas, colons, or line breaks instead.
7. ${EMOJI_RULE[style.emoji_policy]}
8. LENGTH: aim for 650–${style.max_length} characters for the body. Keep it tight, punchy, and effortless to read in 25 seconds.
9. No confidential or sensitive information.

HIGH-ENGAGEMENT LINKEDIN STYLE (CRITICAL — optimize for Likes, Reposts, and effortless clarity)
- ZERO JARGON WALLS: Write so a smart founder, PM, student, or software engineer outside this subfield gets the ENTIRE post effortlessly on the first read while scrolling on their phone. Ban PhD/paper-speak ("prefill stage", "compute-bound rank", "held-out workloads", "co-design approach", "binary metric"). If a technical concept matters, explain it in 8 plain everyday words!
- AIRY LINKEDIN RHYTHM (match the author's samples!):
  * Use 1–2 short, crisp sentences per paragraph, with plenty of blank lines. Never write 4–5 sentence blocks of text.
  * Open with a 1-line scroll-stopper (<120 chars), then a blank line, then a sharp 1-line punchline so readers MUST click "...see more".
  * When sharing key shifts or stats, use a clean "1. / 2. / 3." list or 2–4 short "→" lines so readers can screenshot or repost the value to their team!
- REPOST PSYCHOLOGY: People hit Repost and Like when a post makes a complex shift feel suddenly obvious, exciting, and important for the future of tech/work. Focus on **real-world impact**: what actually changed, why the old way was broken, and what this unlocks next.

STRUCTURE
1. Scroll-stopping 2-line hook: Line 1 = relatable real-world bottleneck or bold shift. Blank line. Line 2 = the surprising twist or news.
2. What happened (in plain English): 2–3 short, airy lines on what was just launched/discovered and why the old approach was broken.
3. The meat (easy to skim): either 2–3 crisp "1. / 2. / 3." or "→" takeaways/numbers, OR 2 short punchy paragraphs explaining the clever trick in everyday language.
4. One honest catch + big-picture closer: 1–2 crisp lines on the real hurdle that remains and why this shift matters next.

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
