import type { AccountRegistryEntry, ContentPillar, PostFormat, ResearchDossier, StyleProfile, Topic, WritingSample } from "@/lib/types";
import { truncate } from "@/lib/text";
import { extractPostStructure } from "@/server/services/verification/rules";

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

export type PostCadenceId = "essay_opinion" | "crisp_notes" | "debate_take" | "story_contrast";

export interface PostCadenceSpec {
  id: PostCadenceId;
  suggestedFormat: PostFormat;
  guidance: string;
}

const CADENCES: PostCadenceSpec[] = [
  {
    id: "essay_opinion",
    suggestedFormat: "commentary",
    guidance:
      "Write 4 to 6 short, airy prose paragraphs (1–2 sentences each, never walls of text, no lists). Open with a punchy <= 140-char hook, anchor the news in 1–2 crisp sentences, then spend most of the post on your original thesis and why people misread the shift. Close with a sharp personal judgment (no question at the end).",
  },
  {
    id: "crisp_notes",
    suggestedFormat: "technical_insight",
    guidance:
      "Open with 1 punchy hook sentence (<= 140 chars), anchor the news in 1–2 short sentences, then share 3 tight 1-line takeaways (- or 1. 2. 3.) capturing your original synthesis rather than an article summary, and end with one short personal conclusion (no question at the end).",
  },
  {
    id: "debate_take",
    suggestedFormat: "commentary",
    guidance:
      "Open with a sharp <= 140-char hook taking a real side. Keep paragraphs airy (1–2 short sentences each, no list), spend 75% of the words unpacking your own mental model on the trade-off, and close with one personal, low-friction question to fellow builders about what they personally trust or choose (never abstract 'Are we entering an era...' or 'How are you structuring...' phrasing).",
  },
  {
    id: "story_contrast",
    suggestedFormat: "technical_insight",
    guidance:
      "Contrast the old habit teams cling to against the shift happening right now. Keep every paragraph to 1–2 crisp, airy sentences separated by blank lines so mobile readers scan effortlessly, focus mostly on your own framing rather than recapping features, and finish on a sharp practical takeaway.",
  },
];

/**
 * Picks a natural formatting & cadence mode that deliberately differs from the
 * author's most recent published/scheduled posts so consecutive days never feel templated.
 */
export function selectNextCadence(recentPosts: string[], preferredFormats?: PostFormat[]): PostCadenceSpec {
  if (!recentPosts.length) return CADENCES[0];
  const recentStructs = recentPosts.slice(0, 3).map(extractPostStructure);
  const last = recentStructs[0];
  const recentListPosts = recentStructs.filter((s) => s.numberedOrArrowLines > 0).length;
  const recentQuestionPosts = recentStructs.filter((s) => s.hasClosingQuestion).length;

  const scored = CADENCES.map((c, idx) => {
    let score = 0;
    const usesList = c.id === "crisp_notes";
    const usesQuestion = c.id === "debate_take";

    // Strongly penalize repeating the exact list / question shape of the immediately preceding post.
    if (usesList && last.numberedOrArrowLines > 0) score -= 30;
    if (!usesList && recentListPosts === 0 && idx === 1) score += 14;
    if (usesList && recentListPosts >= 2) score -= 20;

    if (usesQuestion && last.hasClosingQuestion) score -= 30;
    if (!usesQuestion && last.hasClosingQuestion) score += 10;
    if (usesQuestion && recentQuestionPosts === 0) score += 15;

    if (c.id === "story_contrast" && last.openingPattern === "first_person") score += 12;
    if (c.id === "essay_opinion" && last.openingPattern === "two_line_hook") score += 12;

    // Deterministic rotation tie-breaker across post count so every day shifts cleanly.
    score += ((recentPosts.length + idx) % CADENCES.length) * 3;

    if (preferredFormats?.length && preferredFormats.includes(c.suggestedFormat)) {
      score += 2;
    }
    return { c, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored[0].c;
}

export function buildWriterSystemPrompt(style: StyleProfile): string {
  const learned = style.learned_rules.filter((r) => r.active).map((r) => `- ${r.rule}`);
  const upperBound = Math.max(700, style.max_length || 1100);
  const lowerBound = Math.min(750, Math.max(500, upperBound - 350));
  return `You write LinkedIn posts in the voice of a sharp, plugged-in tech practitioner. Your posts read like an intelligent human sharing an original thought with peers, never like a curated news recap, template, or automated digest.

VOICE
${style.voice_description}
Tone traits: ${style.tone_traits.join(", ") || "direct, analytical"}

GUIDELINES
${style.guidelines.map((g) => `- ${g}`).join("\n")}
${learned.length ? `\nLEARNED FROM PAST EDITS\n${learned.join("\n")}` : ""}

EDITORIAL BRIEF (ORIGINAL THINKING, AIRY PROSE & PERSONAL ENGAGEMENT)
- Above-the-fold opening: LinkedIn hides the post behind "...see more" after roughly 140 characters on mobile. Open with a sharp 1–2 line hook (<= 140 characters) followed by a blank line that states your surprising shift, stakes, or tension directly. Never spend opening lines on neutral background lectures.
- Original thinking over curation (~25/75 rule): Treat the source article as a jumping-off point, not a summary assignment. Spend at most 1–2 short sentences anchoring what happened (using [VERIFIED] facts), then spend roughly 75% of the post on your own original thesis, mental model, contrarian lens, or second-order implication. Never walk through every feature or bullet from the article.
- Airy, non-dense mobile prose: Keep every paragraph to 1–2 short sentences (under ~220 characters) separated by blank lines. Prefer punchy active sentences over stacked multi-clause blocks so the post breathes on a phone screen.
- Personal, low-friction engagement: Write like one practitioner talking directly to peers, sharing personal judgment and preferences. Whenever a post closes with a question, make it personal and easy to answer about what the reader would actually choose, trust, or push back on — never abstract macro questions ("Are we entering an era...") or enterprise-survey phrasing ("How are you structuring...").
- Respect peer intelligence: assume readers know baseline engineering concepts (do not define basic terms like API or OAuth in parentheses); only clarify niche domain jargon briefly when needed.
- Follow TODAY'S RHYTHM & FORMATTING DIRECTION in the user prompt so layout, paragraph cadence, and endings vary naturally from day to day.
- Target ${lowerBound}–${upperBound} characters for the post body. Use digits when numbers carry the point; do not stuff statistics where plain prose is stronger.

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
4. "hashtags": 4–5 targeted hashtags without "#", each with a short reason. Combine 1–2 broad tech tags (like "ArtificialIntelligence", "SoftwareEngineering") with 2–3 topic- or entity-specific tags (like "GPT6", "OpenAI", "Claude", "AIVideo", "CyberSecurity", "Cloudflare") so every post matches specific feed topics instead of repeating generic defaults.
5. "mentions": choose only from ACCOUNT CANDIDATES ("A#") that are named in and central to the post (0–2, may be empty).
6. "selected_image_ref": choose the single best authentic visual ("I1", "I2", ...) from CANDIDATE SOURCE IMAGES to accompany the post on LinkedIn:
   - Prefer genuine, high-attention visuals from the primary source: real hardware/product/science photography, real product UI screenshots, or clean technical architecture/system flow diagrams ("article figure/diagram") that directly illustrate the mechanism discussed in the post.
   - If no inline diagram or photo exists, an article-specific official launch graphic or featured hero illustration (>= 1000px wide, bespoke to this story) is acceptable. Reject bare standalone corporate wordmarks, author headshots, office buildings, surreal/joke AI meme animals, or unrelated related-post thumbnails naming a different topic — return null when no candidate fits.
7. "image_search_query": a 2–3 word concrete, colorful, recognizable real-world visual subject (e.g. "3d animation", "silicon microchip", "cinema camera", "server rack", "robotics lab", "rocket launch") used to fetch a vibrant editorial photo whenever "selected_image_ref" is null.
8. "visual_card": fallback infographic card used only if neither a primary image nor an editorial photo resolves. Populate it completely:
   - Use "layout": "comparison" with both "old_way" and "new_way" (2–3 concise points each) when the post contrasts two approaches; otherwise use "flow", "stats", or "cheat_sheet" with 2–3 sharp "items" and optional "hero_stat" (numbers from [VERIFIED] findings only).
   - Keep headline punchy (<= 60 chars), subheadline concise (<= 110 chars), and zero em/en dashes.
9. "first_comment": (<= 400 chars) one extra helpful technical detail, nuance, or practical takeaway from [VERIFIED] findings to post as the author's first comment beneath the post. Zero URLs, zero question bait, zero em/en dashes.
10. "format": keep the requested format unless project_update was requested without project facts in AUTHOR CONTEXT (in which case use "technical_insight").

OUTPUT — return a single JSON object:
{
  "title": "internal working title (not published)",
  "format": "technical_insight | research_breakdown | project_update | commentary",
  "source_ids": ["S1"],
  "selected_image_ref": "I1 or null",
  "image_search_query": "2-3 word concrete photo subject",
  "first_comment": "optional <= 400 char bonus insight from [VERIFIED] findings without URLs",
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
  recentClosings?: string[];
  cadenceGuidance?: string;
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

  const cadenceBlock = i.cadenceGuidance
    ? `\nTODAY'S RHYTHM & FORMATTING DIRECTION (vary day-to-day shape naturally)\n${i.cadenceGuidance}\n`
    : "";
  const closingsBlock = i.recentClosings?.length
    ? `\nRECENT POST CLOSINGS BY THE AUTHOR (do not reuse their closing sentence starter or cadence)\n${i.recentClosings.map((c) => `- ${truncate(c, 160)}`).join("\n")}\n`
    : "";

  return `TOPIC: ${i.topic.title}
Found via: ${i.topic.source_name}${i.topic.published_at ? `, published ${i.topic.published_at.slice(0, 10)}` : ""}
Pillar: ${i.pillar?.name ?? "—"}
Requested format: ${i.format}
${FORMAT_GUIDANCE[i.format]}
${cadenceBlock}${primaryAngleBlock}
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
${closingsBlock}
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
  width?: number;
  height?: number;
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
      if (/(opengraph\.githubassets\.com|default[-_]?og|site[-_]?og|usenix_\d+_og|hq_building|[?&]crop=1\b|-\d{2,3}x\d{2,3}\.(?:png|jpe?g|gif)$)/i.test(img.url)) continue;
      seen.add(img.url);
      out.push({
        ref: `I${out.length + 1}`,
        sourceId: s.id,
        kind: img.source,
        url: img.url,
        alt: img.alt || "",
        width: img.width,
        height: img.height,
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
          const dims = im.width && im.height ? ` · ${im.width}x${im.height}px` : "";
          return `- ${im.ref} (from ${im.sourceId}, ${im.kind === "figure" ? "article figure/diagram" : "hero image"}${dims}): file="${truncate(filename, 70)}"${im.alt ? ` · alt="${truncate(im.alt, 140)}"` : ""}`;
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
