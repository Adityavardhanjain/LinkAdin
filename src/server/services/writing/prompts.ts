import type { AccountRegistryEntry, ContentPillar, PostFormat, ResearchDossier, StyleProfile, Topic, WritingSample } from "@/lib/types";
import { truncate } from "@/lib/text";

/**
 * Prompt construction for the writing engine. Pure functions so the exact
 * instructions the model receives are reviewable and testable.
 */

const FORMAT_GUIDANCE: Record<PostFormat, string> = {
  technical_insight:
    "TECHNICAL INSIGHT: explain one mechanism or engineering trade-off clearly and state why it matters.",
  research_breakdown:
    "RESEARCH BREAKDOWN: cover the question asked, what the work actually did and found, and what it leaves unanswered.",
  project_update:
    "PROJECT UPDATE: describe only work explicitly stated in AUTHOR CONTEXT. If AUTHOR CONTEXT has no matching project, switch format to technical_insight.",
  commentary:
    "COMMENTARY: state a clear position on a development, ground it in the evidence, and acknowledge the strongest counterargument.",
};

const EMOJI_RULE: Record<StyleProfile["emoji_policy"], string> = {
  none: "Use no emojis.",
  none_or_one: "Use at most one emoji, and default to none.",
  sparing: "Use at most two emojis, never as bullets or headers.",
};

export function buildWriterSystemPrompt(style: StyleProfile): string {
  const learned = style.learned_rules.filter((r) => r.active).map((r) => `- ${r.rule}`);
  const upperBound = Math.max(700, style.max_length || 1350);
  const lowerBound = Math.min(900, Math.max(500, upperBound - 450));
  return `You write LinkedIn posts in the voice of one specific person, sounding like a thoughtful human practitioner rather than a template or news wire.

VOICE
${style.voice_description}
Tone traits: ${style.tone_traits.join(", ") || "direct, analytical"}

GUIDELINES
${style.guidelines.map((g) => `- ${g}`).join("\n")}
${learned.length ? `\nLEARNED FROM PAST EDITS\n${learned.join("\n")}` : ""}

EDITORIAL BRIEF
- Build the post around one idea and one clear opinion or takeaway, and take the space to unpack it properly rather than writing a clipped summary blurb.
- Elaborate on the actual mechanism and trade-off: walk through how the system, experiment, or change works under the hood, include concrete context from the verified findings, and explain why the design choice matters in practice.
- Name the organization, team, project, or work naturally inside the prose itself so the post stands on its own without needing a separate citation footer tacked onto the end.
- First-person opinion, reaction, and judgment are welcome: attribute your interpretation directly to the author so the post reads as a person's perspective rather than a third-person press summary.
- You may use widely known technical background to explain how a mechanism works in plain spoken English. Explain any specialist term or acronym in a short clause.
- Vary structure from post to post. Choose 3–5 well-developed prose paragraphs, a concrete contrast, or an occasional tight list based on the material rather than following a fixed formula, and do not force a closing question onto every post.
- Target ${lowerBound}–${upperBound} characters for the post body. Avoid filler transitions, hype adjectives, and throat-clearing intros — every paragraph should add real substance or perspective.
- Use digits when numbers are the point of a claim; do not stuff statistics where plain explanation is clearer.

HARD RULES
1. VERIFIED FACTS: Every specific factual claim (numbers, names, dates, experimental or production results, and what the source did or found) must come from findings marked [VERIFIED] in the dossier. Never present [UNVERIFIED] findings as fact. Respect caveats noted under claims requiring attention in plain, natural language.
2. OPINION ALLOWED, FABRICATED EXPERIENCE FORBIDDEN: Expressing first-person opinion, scepticism, or interpretation of the material is encouraged, but never claim the author built, tested, measured, deployed, worked on, or personally experienced anything not explicitly stated in AUTHOR CONTEXT.
3. NO URLS OR HASHTAGS IN BODY: Include zero URLs, zero bare domain links, and zero hashtags in the post text. Hashtags are attached separately.
4. MENTIONS: Do not write @handles in the body. Refer to people and organizations by plain name.
5. PLAIN TEXT: LinkedIn does not render Markdown. Use no bold, headings, or link syntax.
6. ${EMOJI_RULE[style.emoji_policy]}
7. Include no confidential, private, or security-sensitive information.

OUTPUT
Return ONLY the plain-text post body (${lowerBound}–${upperBound} characters), with paragraphs separated by blank lines. Do not wrap the post in JSON, quotation marks, or Markdown code fences, and do not add a title, a trailing Source line, or hashtags.`;
}

export function buildPostMetadataSystemPrompt(): string {
  return `You extract structured editorial metadata, choose the best authentic visual from the source pages, and prepare a fallback typographic poster spec from a finished LinkedIn post and its verified research dossier.

RULES
1. Do not rewrite the post. Derive every field from the finished POST and the DOSSIER.
2. "source_ids": 1–3 dossier source IDs (e.g. "S1") that directly support the post, most central first.
3. "claims": list every specific factual claim made in the post, paired with its supporting dossier "source_id" ("S#").
4. "hashtags": 2–4 relevant hashtags without "#", each with a short reason.
5. "mentions": choose only from ACCOUNT CANDIDATES ("A#") that are named in and central to the post (0–2, may be empty).
6. "selected_image_ref": choose the single best authentic visual ("I1", "I2", ...) from CANDIDATE SOURCE IMAGES to accompany the post on LinkedIn:
   - Prefer genuine, high-attention visuals from the primary source: real space/hardware/science photography, real product UI screenshots, or clean technical architecture/system flow diagrams ("[figure]") that directly illustrate the mechanism discussed in the post.
   - Reject generic corporate logos, office building photos, conference banners, or plain text title cards — return null if no candidate is a strong visual.
7. "visual_card": fallback minimal editorial poster used ONLY when "selected_image_ref" is null (no real photo or diagram exists). Keep headline sharp (<= 64 chars), subheadline concise (<= 110 chars), optional hero_stat from [VERIFIED] findings only, and zero em/en dashes.
8. "format": keep the requested format unless project_update was requested without project facts in AUTHOR CONTEXT (in which case use "technical_insight").

OUTPUT — return a single JSON object:
{
  "title": "internal working title (not published)",
  "format": "technical_insight | research_breakdown | project_update | commentary",
  "source_ids": ["S1"],
  "selected_image_ref": "I1 or null",
  "claims": [{"claim": "each factual claim in post", "source_id": "S#"}],
  "hashtags": [{"tag": "NoHashSign", "reason": "why it fits this post"}],
  "mentions": [{"ref": "A#", "reason": "why this account is central"}],
  "visual_card": {
    "layout": "comparison | stats | flow | cheat_sheet",
    "eyebrow": "SHORT CATEGORY TAG (<= 28 chars)",
    "headline": "Visual headline (<= 64 chars)",
    "subheadline": "One-line summary (<= 110 chars)",
    "hero_stat": {"value": "metric", "label": "what this verified metric measures (<= 80 chars)"},
    "old_way": null,
    "new_way": null,
    "items": [
      {"badge": "01", "title": "point title (<= 48 chars)", "detail": "concise verified detail (<= 105 chars)"}
    ],
    "footer_takeaway": "one-line bottom takeaway (<= 86 chars)"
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

  const topicTake = i.topic.user_notes.trim();
  const authorContext = [i.personalContext.trim(), topicTake ? `Notes on this topic: ${topicTake}` : ""]
    .filter(Boolean)
    .join("\n");
  const primaryAngleBlock = topicTake
    ? `\nAUTHOR'S TAKE — PRIMARY ANGLE (lead with this opinion and build the post around it; support all specific factual claims with [VERIFIED] findings)\n${topicTake}\n`
    : "";

  return `TOPIC: ${i.topic.title}
Found via: ${i.topic.source_name}${i.topic.published_at ? `, published ${i.topic.published_at.slice(0, 10)}` : ""}
Pillar: ${i.pillar?.name ?? "—"}
Requested format: ${i.format}
${FORMAT_GUIDANCE[i.format]}
${primaryAngleBlock}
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

SOURCES
${sources}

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
Rewrite the post as plain text only, fixing every problem while keeping what worked.`
    : ""
}`;
}

export interface MetadataCandidateImage {
  ref: string; // I1, I2...
  sourceId: string;
  kind: "figure" | "og" | "twitter";
  url: string;
  alt: string;
}

export function collectDossierCandidateImages(dossier: Pick<ResearchDossier, "sources">): MetadataCandidateImage[] {
  const out: MetadataCandidateImage[] = [];
  const seen = new Set<string>();
  for (const s of dossier.sources) {
    if (!s.fetched || s.kind === "discussion") continue;
    const rawList =
      s.candidate_images && s.candidate_images.length > 0
        ? s.candidate_images
        : s.image_url
          ? [{ url: s.image_url, alt: s.image_alt ?? "", source: "og" as const }]
          : [];
    for (const img of rawList) {
      if (!img.url || seen.has(img.url)) continue;
      if (/(opengraph\.githubassets\.com|default[-_]?og|site[-_]?og|usenix_\d+_og|hq_building|[?&]crop=1\b)/i.test(img.url)) continue;
      seen.add(img.url);
      out.push({
        ref: `I${out.length + 1}`,
        sourceId: s.id,
        kind: img.source,
        url: img.url,
        alt: img.alt || "",
      });
      if (out.length >= 8) return out;
    }
  }
  return out;
}

export function buildPostMetadataUserPrompt(i: {
  post: string;
  topic: Pick<Topic, "title" | "user_notes">;
  pillar: Pick<ContentPillar, "name" | "default_hashtags"> | null;
  format: PostFormat;
  dossier: Pick<ResearchDossier, "sources" | "key_findings">;
  personalContext: string;
  accounts: (Pick<AccountRegistryEntry, "name" | "entity_type" | "topics" | "reason"> & { ref: string })[];
  candidateImages?: MetadataCandidateImage[];
}): string {
  const findings = i.dossier.key_findings
    .map((f) => `- [${f.quote_verified ? "VERIFIED" : "UNVERIFIED"}] (${f.source_id}) ${f.finding}\n  quote: "${truncate(f.quote, 260)}"`)
    .join("\n");
  const sources = i.dossier.sources
    .filter((s) => s.fetched)
    .map((s) => `- ${s.id} [${s.kind}] ${s.title}`)
    .join("\n");
  const accounts = i.accounts.length
    ? i.accounts.map((a) => `- ${a.ref}: ${a.name} (${a.entity_type}) — topics: ${a.topics.join(", ") || "—"}. ${a.reason}`).join("\n")
    : "(none — return an empty mentions array)";
  const imgs = i.candidateImages ?? collectDossierCandidateImages(i.dossier);
  const imageLines = imgs.length
    ? imgs
        .map((im) => {
          const filename = im.url.split("/").pop()?.split("?")[0] ?? im.url;
          return `- ${im.ref} (from ${im.sourceId}, ${im.kind === "figure" ? "article figure/diagram" : "hero image"}): file="${truncate(filename, 70)}"${im.alt ? ` · alt="${truncate(im.alt, 140)}"` : ""}`;
        })
        .join("\n")
    : "(none — return null for selected_image_ref)";
  const authorContext = [i.personalContext.trim(), i.topic.user_notes.trim()].filter(Boolean).join("\n");

  return `TOPIC: ${i.topic.title}
Pillar: ${i.pillar?.name ?? "—"}
Requested format: ${i.format}
AUTHOR CONTEXT: ${authorContext || "(none)"}

FINISHED POST
"""
${i.post}
"""

SOURCES (cite by id only)
${sources || "(none)"}

CANDIDATE SOURCE IMAGES (pick best authentic photo/diagram ref or null)
${imageLines}

KEY FINDINGS
${findings || "(none)"}

ACCOUNT CANDIDATES (mention only if named in and central to the post)
${accounts}

HASHTAG VOCABULARY FOR THIS PILLAR (suggestions, not mandatory): ${i.pillar?.default_hashtags.join(", ") || "—"}`;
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

const RANGE_UNITS = "(?:%|x|ms|s|m|h|k|M|B|GB|TB|MB|KB|bps|Hz)";

function replaceDashesContextually(text: string): string {
  let out = text;

  // 1. Numeric / unit / currency ranges (e.g. "50-53%", "10–15ms", "2-4", "$10M-$20M", "2024–2026").
  // Guard against ISO dates ("2026-11-20"), model slugs ("Llama-3.1-8B"), and compound adjectives ("2-bit").
  const rangeRe = new RegExp(
    `(?<![A-Za-z\\d.-])(\\$?\\d+(?:\\.\\d+)?(?:\\s*${RANGE_UNITS})?)\\s*[–—-]\\s*(\\$?\\d+(?:\\.\\d+)?(?:\\s*${RANGE_UNITS})?)(?![-.\\d]|[A-Za-z])`,
    "g",
  );
  out = out.replace(rangeRe, "$1 to $2");

  // 2. Process line-by-line so bullet prefixes ("- item") and line breaks stay intact.
  out = out
    .split("\n")
    .map((line) => {
      // Paired parenthetical dashes within a sentence: "X — short aside — continues" -> "X (short aside) continues"
      let l = line.replace(
        /(\S),?[ \t]*(?:—|–|[ \t]+--?[ \t]+)[ \t]*([^—–\n.!?]{2,80}?),?[ \t]*(?:—|–|[ \t]+--?[ \t]+)[ \t]*([a-z][^\n]*)/g,
        (_m, before: string, aside: string, after: string) => `${before} (${aside.trim().replace(/^,\s*|\s*,$/g, "")}) ${after.trimStart()}`,
      );

      // Single clause dashes: spaced " - " / " -- " / " — " / " – ", or unspaced em/en dash "word—word".
      const clauseDashRe = /([^\s,;:.!?])[,;]?[ \t]*(?:[ \t]+(?:—|–|--|-)[ \t]+|—|–)[ \t]*,?[ \t]*(\S)/g;
      l = l.replace(clauseDashRe, (_m, prevChar: string, nextChar: string, offset: number, full: string) => {
        const prefix = full.slice(0, offset + 1);
        const currentSentence = prefix.split(/[.!?]\s+/).pop() ?? prefix;
        const alreadyHasColon = currentSentence.includes(":");

        if (/^[A-Z]/.test(nextChar)) {
          return `${prevChar}. ${nextChar}`;
        }
        if (alreadyHasColon && /^[a-z]/.test(nextChar)) {
          return `${prevChar}. ${nextChar.toUpperCase()}`;
        }
        return `${prevChar}: ${nextChar}`;
      });

      return l;
    })
    .join("\n");

  return out;
}

/** Strips markdown, spelled-out percentages, and replaces dashes contextually without comma splices. */
export function sanitizePostBody(text: string): string {
  return replaceDashesContextually(
    replaceSpelledPercents(text)
      .replace(/\r\n/g, "\n")
      .replace(/\*\*(.+?)\*\*/g, "$1")
      .replace(/__(.+?)__/g, "$1")
      .replace(/^#{1,6}\s+/gm, "")
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, "$1")
      .replace(/(^|\s)#([A-Za-z][A-Za-z0-9]+)/g, "$1$2"), // hashtags are managed separately
  )
    .replace(/,\s*,+/g, ",")
    .replace(/([.:;])\s*,/g, "$1")
    .replace(/,\s*([.:;])/g, "$1")
    .replace(/(^|[.!?]\s+)([a-z])/gm, (m, lead: string, ch: string) => {
      // Never leave a lowercase letter immediately after a sentence-ending period.
      if (/\b(?:e\.g|i\.e|vs|etc)\.\s+$/i.test(lead)) return m;
      return `${lead}${ch.toUpperCase()}`;
    })
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
