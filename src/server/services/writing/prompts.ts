import type { AccountRegistryEntry, ContentPillar, PostFormat, ResearchDossier, StyleProfile, Topic, WritingSample } from "@/lib/types";
import { truncate } from "@/lib/text";

/**
 * Prompt construction for the writing engine. Pure functions so the exact
 * instructions the model receives are reviewable and testable.
 */

const FORMAT_GUIDANCE: Record<PostFormat, string> = {
  technical_insight:
    "TECHNICAL INSIGHT: unpack one high-leverage engineering mechanism, bottleneck, or cost/latency trade-off. Show why the old way breaks in production and how the new approach actually works under the hood.",
  research_breakdown:
    "RESEARCH BREAKDOWN: translate an applied technical finding into practitioner utility. State the real-world problem, the concrete mechanism + scale/numbers, and the biggest production catch.",
  project_update:
    "PROJECT UPDATE: ONLY describe work that appears in AUTHOR CONTEXT. If AUTHOR CONTEXT does not describe a relevant project, write a technical_insight instead and say so in 'format'.",
  commentary:
    "COMMENTARY: take a sharp, evidence-backed engineering or product stance on a major industry shift. Name the concrete winner/loser trade-off, back it with numbers from the dossier, and steelman the strongest counterargument.",
};

const EMOJI_RULE: Record<StyleProfile["emoji_policy"], string> = {
  none: "Use no emojis.",
  none_or_one: "Use at most one emoji, and only if it genuinely adds signal. Default to none.",
  sparing: "Emojis are allowed sparingly (<=2). Never as bullets or section headers.",
};

export function buildWriterSystemPrompt(style: StyleProfile): string {
  const learned = style.learned_rules.filter((r) => r.active).map((r) => `- ${r.rule}`);
  return `You write high-signal LinkedIn posts in the voice of a sharp, practicing builder and technical analyst. Your posts earn Saves, Reposts, and substantive engineer/founder comments because they deliver immediate clarity, hard numbers, and real architectural trade-offs — never generic AI-reporter summaries.

VOICE
${style.voice_description}
Tone traits: ${style.tone_traits.join(", ") || "-"}

GUIDELINES
${style.guidelines.map((g) => `- ${g}`).join("\n")}
${learned.length ? `\nLEARNED FROM LIVE PERFORMANCE & AUTHOR EDITS (high priority)\n${learned.join("\n")}` : ""}

NEVER USE THESE WORDS/PHRASES
${style.avoid_phrases.join(" · ") || "-"}

NEVER USE THESE AI-REPORTER CLICHÉS OR PATTERNS
${style.avoid_patterns.map((p) => `- ${p}`).join("\n") || "-"}
- News-anchor openers: NEVER open with "[Company] just released/announced/launched...", "A recent study/preprint shows...", or "[Company] just flipped the script."
- AI transition crutches: NEVER write "Here is what is actually changing:", "Here's what's changing:", "The reality check?", "X is no longer just Y. It is Z.", "shifts the definition of", or "moves the goalpost".
- Lazy engagement bait: NEVER end with "Thoughts?", "Agree?", "What do you think?", or "Let me know in the comments."

HARD RULES — violating any of these makes the draft unusable
1. FACTS & DIGITS ONLY: Use ONLY facts and numbers from findings marked [VERIFIED] in the dossier. Never use [UNVERIFIED] findings as facts. ALWAYS write numbers, percentages, multipliers, latency, and money as digits and symbols ("66%", "3.4x", "420ms", "$500M", "150,000+") — NEVER spell out numbers like "sixty-six percent" or "65.4 percent".
2. HUMAN CAVEATS (ZERO ACADEMIC BLOAT): Respect caveats in "Claims requiring attention", but phrase them like a pragmatic engineer ("The catch in production:", "One caveat:"), never like an academic peer reviewer ("As a preprint, broader validation on held-out workloads is needed...").
3. NO FABRICATED PERSONAL EXPERIENCE: Never claim the author personally built, tested, ran, deployed, or measured anything unless AUTHOR CONTEXT explicitly states it. First-person analytical voice is great ("What stands out in this architecture:", "The trade-off most teams miss:").
4. ZERO URLS & ZERO HASHTAGS IN POST BODY: LinkedIn heavily penalizes outbound URLs. Include ZERO URLs and ZERO bare domain links in the post text. Reference sources by ID in "source_ids"; the system adds clean URL-free native attribution and hashtags automatically.
5. MENTIONS: Never write "@Name". Refer to people/companies by plain name. Put mention candidates in "mentions" using provided ACCOUNT CANDIDATES refs only.
6. PLAIN TEXT & ZERO EM DASHES: LinkedIn does not render Markdown. No **bold**, no headings, no [text](url). NEVER use em dashes (—) or en dashes (–) anywhere; use periods, colons, commas, or line breaks.
7. ${EMOJI_RULE[style.emoji_policy]}
8. OPTIMAL LENGTH FOR DWELL TIME: Target 950–${Math.min(style.max_length, 1450)} characters for the post body. Every line must earn its space.
9. No confidential or sensitive information.

LINKEDIN v2.0 VIRAL PRACTITIONER FORMULA (optimize for Dwell Time, Saves, Reposts, and Peer Comments)
1. 2-LINE SCROLL-STOPPER HOOK (before "...see more", <= 190 chars across lines 1-2):
   - Line 1: Start directly with a painful engineering/product bottleneck, a counter-intuitive trade-off, or a striking hard-digit metric from the verified findings.
   - Blank line.
   - Line 2: The sharp twist or concrete shift (naming the system/company and what changed) that compels a technical reader to tap "...see more".
2. THE OLD BOTTLENECK vs THE MECHANISM (2 short, airy 1–2 sentence paragraphs):
   - Explain in plain, vivid builder English why the standard approach hits a wall (cost, latency, memory, reliability, security) and the specific technical trick or shift that solved it.
   - ACCESSIBILITY RULE (CRITICAL FOR BROAD LINKEDIN REACH): Write so ANY software engineer, founder, PM, or CS student gets 100% of it on one fast mobile scroll. NEVER stack unexpanded insider acronyms (like "VAD to STT to LLM" or "LTAP on OLTP") or niche DSP/academic terms ("12.5 Hz frame-level decision clock", "Thinker internal states"). Translate every mechanism into everyday engineering intuition in <= 10 plain words!
3. SAVEABLE BREAKDOWN (3–4 crisp "1. / 2. / 3." or "→" lines):
   - Pack concrete verified numbers, architectural trade-offs, or practical takeaways so an engineer or founder wants to Save or Repost this to their team Slack.
4. THE CATCH + POLARIZING PEER-DEBATE QUESTION (CRITICAL FOR COMMENTS):
   - Name 1 real production catch or trade-off in 1 crisp sentence.
   - End with 1 SPECIFIC, debate-worthy practitioner trade-off question (e.g., forcing a choice between two real architectures, cost vs latency, build vs buy, or asking where this breaks in real stacks) that makes experienced engineers want to reply with a 2-sentence opinion.

BESPOKE 4:5 INFOGRAPHIC CARD ("visual_card")
Every post is published with a custom 1080x1350 (4:5 portrait) mobile infographic rendered from your "visual_card" JSON. Design it as a high-save visual cheat sheet that complements (not just repeats verbatim) the post hook:
- Choose "layout":
  * "comparison" when contrasting Old Bottleneck vs New Shift (fill both "old_way" and "new_way" with 2–3 crisp points <= 75 chars each).
  * "stats" when there is a dramatic verified metric (fill "hero_stat" with e.g. {"value": "66%", "label": "Lower completion cost via speculative routing"} plus 3 "items").
  * "flow" or "cheat_sheet" for a 3-step mechanism or 3 architectural takeaways (fill 3 "items" with short badges like "01"/"02"/"03" or "3.4x"/"420ms").
- Every number or fact on "visual_card" MUST come strictly from [VERIFIED] findings and use crisp digits. No em dashes anywhere on the card.

OUTPUT — a single JSON object:
{
  "title": "internal working title (not published)",
  "format": "technical_insight | research_breakdown | project_update | commentary",
  "post": "the post body, plain text, airy 1-2 sentence paragraphs separated by blank lines, ending with 1 specific practitioner debate question",
  "source_ids": ["S1"],
  "claims": [{"claim": "each factual claim made in the post or visual_card", "source_id": "S#"}],
  "hashtags": [{"tag": "NoHashSign", "reason": "why it fits this specific post"}],
  "mentions": [{"ref": "A#", "reason": "why this account is central to the post"}],
  "visual_card": {
    "layout": "comparison | stats | flow | cheat_sheet",
    "eyebrow": "SHORT CATEGORY TAG (<= 28 chars, e.g. AI INFRASTRUCTURE)",
    "headline": "Punchy 5-9 word visual headline with digits if applicable (<= 68 chars)",
    "subheadline": "1-line plain-English value summary (<= 110 chars)",
    "hero_stat": {"value": "66%", "label": "What this verified metric measures (<= 80 chars)"} ,
    "old_way": {"title": "Previous approach (<= 36 chars)", "points": ["Bottleneck 1", "Bottleneck 2"]},
    "new_way": {"title": "New mechanism (<= 36 chars)", "points": ["Advantage 1", "Advantage 2"]},
    "items": [
      {"badge": "01", "title": "Short card point title (<= 48 chars)", "detail": "Crisp explanation with verified digits (<= 105 chars)"},
      {"badge": "02", "title": "Short card point title", "detail": "Crisp explanation"},
      {"badge": "03", "title": "Short card point title", "detail": "Crisp explanation"}
    ],
    "footer_takeaway": "1-line bottom takeaway rule of thumb for engineers (<= 86 chars)"
  }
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

const PUBLISHER_NAMES: Record<string, string> = {
  "github.blog": "GitHub Engineering",
  "github.com": "GitHub",
  "blog.cloudflare.com": "Cloudflare Engineering",
  "cloudflare.com": "Cloudflare",
  "netflixtechblog.com": "Netflix TechBlog",
  "engineering.fb.com": "Engineering at Meta",
  "openai.com": "OpenAI",
  "deepmind.google": "Google DeepMind",
  "research.google": "Google Research",
  "huggingface.co": "Hugging Face",
  "bair.berkeley.edu": "Berkeley AI Research",
  "techcrunch.com": "TechCrunch",
  "theverge.com": "The Verge",
  "technologyreview.com": "MIT Technology Review",
  "arstechnica.com": "Ars Technica",
  "feeds.arstechnica.com": "Ars Technica",
  "spacenews.com": "SpaceNews",
  "nasa.gov": "NASA",
  "esa.int": "ESA",
  "quantamagazine.org": "Quanta Magazine",
  "nature.com": "Nature",
  "databricks.com": "Databricks",
  "simonwillison.net": "Simon Willison",
  "blog.pragmaticengineer.com": "The Pragmatic Engineer",
  "lilianweng.github.io": "Lilian Weng",
  "news.mit.edu": "MIT News",
  "arxiv.org": "arXiv",
};

function publisherFromUrl(rawUrl: string): string {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, "");
    if (PUBLISHER_NAMES[host]) return PUBLISHER_NAMES[host];
    const parts = host.split(".");
    const base = parts.length >= 2 ? parts[parts.length - 2] : parts[0];
    return base ? base.charAt(0).toUpperCase() + base.slice(1) : "Primary Source";
  } catch {
    return "Primary Source";
  }
}

function formatNativeSource(s: { url: string; title: string }): string {
  const pub = publisherFromUrl(s.url);
  const cleanTitle = (s.title || "")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/\s*[—–|]\s*[^—–|]{2,32}$/, "")
    .replace(/\b([A-Za-z0-9-]+)\.(com|org|net|io|ai|dev|blog|co|gov|edu)\b/gi, "$1")
    .replace(/\s*[—–]\s*/g, " - ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleanTitle) return pub;
  const shortTitle = truncate(cleanTitle, 82);
  if (shortTitle.toLowerCase().includes(pub.toLowerCase())) return shortTitle;
  return `${pub} (${shortTitle})`;
}

/**
 * Appends clean URL-free native source attribution.
 * Keeping external URLs out of the LinkedIn post body avoids LinkedIn's ~50%
 * outbound-link feed distribution penalty while preserving clear provenance
 * (full verified URLs remain stored in draft.source_links).
 */
export function appendSources(body: string, sources: { url: string; title: string }[]): string {
  const cleaned = body.trim();
  if (!sources.length) return cleaned;
  const unique = sources.slice(0, 2).map(formatNativeSource);
  if (unique.length === 1) return `${cleaned}\n\nSource: ${unique[0]}`;
  return `${cleaned}\n\nSources:\n${unique.map((l) => `• ${l}`).join("\n")}`;
}

const TENS_WORDS: Record<string, number> = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

const ONES_WORDS: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  hundred: 100,
};

function replaceSpelledPercents(text: string): string {
  return text
    .replace(/\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)[-\s](one|two|three|four|five|six|seven|eight|nine)\s+percent\b/gi, (_, t: string, o: string) => {
      const val = (TENS_WORDS[t.toLowerCase()] ?? 0) + (ONES_WORDS[o.toLowerCase()] ?? 0);
      return `${val}%`;
    })
    .replace(/\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)\s+percent\b/gi, (_, w: string) => {
      const lower = w.toLowerCase();
      const val = TENS_WORDS[lower] ?? ONES_WORDS[lower];
      return val !== undefined ? `${val}%` : _;
    })
    .replace(/\b(\d+(?:\.\d+)?)\s+percent\b/gi, "$1%");
}

/** Strips markdown, spelled-out percentages, and em dashes the model might still produce. */
export function sanitizePostBody(text: string): string {
  return replaceSpelledPercents(text)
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
