import type { RuleFinding, StyleProfile } from "@/lib/types";
import { canonicalizeUrl } from "@/server/services/dedup";
import { extractUrls, normalizeForMatch, textSimilarity } from "@/lib/text";

/**
 * Deterministic editorial checks. These run before (and independently of) the
 * LLM evaluator, so critical failures are caught even if the model misses them.
 * Severity "block" = draft cannot pass QA.
 */

export const LINKEDIN_MAX_CHARS = 3000;

export interface RuleContext {
  style: Pick<StyleProfile, "avoid_phrases" | "emoji_policy" | "max_length">;
  allowedUrls: string[];
  /** Personal facts the author has supplied (style.personal_context + topic notes). */
  authorContext: string;
  recentConclusions?: string[];
  /** Up to the last 8 published posts, used to detect structural repetition. */
  recentPosts?: string[];
}

export interface PostStructure {
  openingPattern: "question" | "two_line_hook" | "first_person" | "stat_lead" | "prose";
  numberedOrArrowLines: number;
  hasClosingQuestion: boolean;
  paragraphCount: number;
}

function isSingleShortSentence(para: string, maxChars: number): boolean {
  if (!para || para.includes("\n") || para.length > maxChars) return false;
  const sentences = para.split(/[.!?]+\s+\S/);
  return sentences.length <= 1;
}

export function extractPostStructure(content: string): PostStructure {
  const { body } = stripSources(content);
  const paragraphs = body
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  const firstPara = paragraphs[0] ?? "";
  const secondPara = paragraphs[1] ?? "";
  const firstLine = firstPara.split("\n")[0]?.trim() ?? "";
  const firstSentence = firstLine.split(/(?<=[.!?])\s+/)[0] ?? firstLine;

  let openingPattern: PostStructure["openingPattern"] = "prose";
  if (/\?\s*$/.test(firstLine)) {
    openingPattern = "question";
  } else if (isSingleShortSentence(firstPara, 140) && isSingleShortSentence(secondPara, 160)) {
    openingPattern = "two_line_hook";
  } else if (/^(i\b|i['’](m|d|ve|ll)\b|my\b|we\b|what i\b)/i.test(firstLine)) {
    openingPattern = "first_person";
  } else if (/\d/.test(firstSentence)) {
    openingPattern = "stat_lead";
  }

  const numberedOrArrowLines = (body.match(/^\s*(\d+[.)]|→|->)\s+/gmu) ?? []).length;
  const lastPara = paragraphs[paragraphs.length - 1] ?? "";
  const hasClosingQuestion = /\?\s*$/.test(lastPara);

  return {
    openingPattern,
    numberedOrArrowLines,
    hasClosingQuestion,
    paragraphCount: paragraphs.length,
  };
}

function countMatchingStructureTraits(a: PostStructure, b: PostStructure): number {
  let matches = 0;
  if (a.openingPattern === b.openingPattern) matches++;
  if (a.numberedOrArrowLines === b.numberedOrArrowLines) matches++;
  if (a.hasClosingQuestion === b.hasClosingQuestion) matches++;
  if (a.paragraphCount === b.paragraphCount) matches++;
  return matches;
}

const EMOJI_RE = /\p{Extended_Pictographic}/gu;

const GENERIC_OPENERS: RegExp[] = [
  /^in today'?s\b/i,
  /^in (the|an) (ever[- ]evolving|fast[- ]paced|rapidly)/i,
  /^have you ever (wondered|thought)/i,
  /^imagine (a world|if)/i,
  /^picture this/i,
  /^let'?s (talk|dive|discuss)/i,
  /^(big|exciting|huge) news/i,
  /^i'?m (so )?(excited|thrilled|happy|proud) to/i,
  /^(here'?s|this is) (why|what|how) .{0,40}(matters|changes everything)/i,
  /^a recent (preprint|study|paper|report)\b/i,
  /\bflipped the script\b/i,
  /^\p{Extended_Pictographic}/u,
];

const GENERIC_CLOSERS: RegExp[] = [
  /what do you think\??$/i,
  /\b(thoughts|agree|disagree)\?$/i,
  /let me know (in the comments|your thoughts|what you think)/i,
  /(how about you|what about you)\??$/i,
  /drop (a|your) comment/i,
  /(follow|repost|share) (me )?(for more|if you)/i,
  /what are your thoughts\??$/i,
  /^(are we (moving toward|entering)|will the industry|how are you structuring)\b/i,
];

/** First-person claims of having personally built, tested, measured, deployed, or worked on something (distinct from first-person opinion). */
const EXPERIENCE_PATTERNS: RegExp[] = [
  /\b(I|we)\s+(have\s+|'ve\s+|had\s+|recently\s+|just\s+)?(built|created|developed|tested|benchmarked|ran|trained|fine-tuned|deployed|implemented|measured|experimented|prototyped|shipped|replicated|reproduced|profiled|migrated|designed|led|launched|interviewed|surveyed|worked\s+on)\b/i,
  /\b(I|we)\s*(have|'ve)\s+been\s+(working\s+on|building|using|experimenting|testing|running|deploying)\b/i,
  /\bin my (experience|work|research|lab|team|company|project|experiments?|production)\b/i,
  /\b(at|in) my (company|job|workplace|employer|startup|team)\b/i,
  /\bwhen I (worked|was working|built|tried|tested|used|ran|deployed|measured)\b/i,
  /\bmy (team|colleagues|students|startup|company|lab|employer)\b/i,
  /\b(I|we)\s+(tried|used)\s+(this|it|them|their)\b/i,
  /\bI\s+noticed\s+in\s+my\b/i,
  /\bour (team|results|experiments?|benchmarks?|system|paper|production|deployment)\b/i,
];

const SENSITIVE_PATTERNS: { re: RegExp; label: string; severity: "block" | "warn" }[] = [
  { re: /\b(sk-[A-Za-z0-9_-]{16,}|sk-ant-[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{30,}|xox[abpr]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{30,})\b/, label: "Looks like an API key or access token", severity: "block" },
  { re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/, label: "Private key material", severity: "block" },
  { re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/, label: "Email address", severity: "block" },
  { re: /(?<!\d)(\+?\d{1,3}[\s-]?)?(\(?\d{3,5}\)?[\s-]?)\d{3,4}[\s-]?\d{4}(?!\d)/, label: "Phone-number-like sequence", severity: "warn" },
  { re: /\b(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/, label: "Private IP address", severity: "block" },
  { re: /\b(confidential|internal only|internal-only|under nda|not public yet|under embargo|embargoed|proprietary data|do not share)\b/i, label: "Confidentiality language", severity: "block" },
];

function stripSources(content: string): { body: string; sourcesBlock: string } {
  const idx = content.search(/\n\s*Sources?:/);
  if (idx === -1) return { body: content.trim(), sourcesBlock: "" };
  return { body: content.slice(0, idx).trim(), sourcesBlock: content.slice(idx) };
}

function excerptAround(text: string, index: number, len = 80): string {
  const start = Math.max(0, index - 20);
  return text.slice(start, start + len).replace(/\s+/g, " ").trim();
}

export function runRuleChecks(content: string, ctx: RuleContext): RuleFinding[] {
  const findings: RuleFinding[] = [];
  const { body } = stripSources(content);
  const norm = ` ${normalizeForMatch(body)} `;

  // Length (target 500–900 chars by default)
  if (content.length > LINKEDIN_MAX_CHARS) {
    findings.push({ rule: "length_limit", severity: "block", message: `Post is ${content.length} characters; LinkedIn allows ${LINKEDIN_MAX_CHARS}.` });
  } else if (body.length > ctx.style.max_length + 100) {
    findings.push({ rule: "length_style", severity: "warn", message: `Body is ${body.length} characters; your profile targets ≤ ${ctx.style.max_length}.` });
  }
  if (body.length < 300) findings.push({ rule: "too_short", severity: "warn", message: "Under 300 characters — too brief to develop a clear point." });

  // Avoid list
  for (const phrase of ctx.style.avoid_phrases) {
    const p = normalizeForMatch(phrase);
    if (p && norm.includes(` ${p} `)) {
      findings.push({ rule: "avoid_phrase", severity: "warn", message: `Uses avoided phrase "${phrase}".`, excerpt: phrase });
    }
  }

  // Emojis
  const emojis = (body.match(EMOJI_RE) ?? []).length;
  const maxEmoji = ctx.style.emoji_policy === "none" ? 0 : ctx.style.emoji_policy === "none_or_one" ? 1 : 3;
  if (emojis > maxEmoji) findings.push({ rule: "emoji", severity: "warn", message: `${emojis} emojis (policy allows ${maxEmoji}).` });

  // Bullets (allow crisp 3-5 item takeaways/stats; only warn on excessive bullet walls)
  const bullets = (body.match(/^\s*([-•*▪●✅👉→]|\d+[.)])\s+/gmu) ?? []).length;
  if (bullets >= 8) findings.push({ rule: "bullets", severity: "warn", message: `${bullets} bullet lines — keep lists tight (3–5 items max).` });

  // Dense wall-of-text paragraphs (> 280 chars on non-list prose)
  const densePara = body
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .find((p) => p.length > 280 && !/^\s*([-•*▪●✅👉→]|\d+[.)])\s+/m.test(p));
  if (densePara) {
    findings.push({
      rule: "dense_paragraph",
      severity: "warn",
      message: "Contains a dense paragraph (> 280 chars) — break into airy 1–2 sentence paragraphs for mobile readability.",
      excerpt: densePara.slice(0, 120),
    });
  }

  // Opening
  const firstLine = body.split("\n").find((l) => l.trim())?.trim() ?? "";
  if (GENERIC_OPENERS.some((re) => re.test(firstLine))) {
    findings.push({ rule: "generic_opening", severity: "warn", message: "Opening reads like a generic AI/LinkedIn hook.", excerpt: firstLine.slice(0, 120) });
  }

  // Closing
  const lastPara = body.split(/\n\s*\n/).pop()?.trim() ?? "";
  if (GENERIC_CLOSERS.some((re) => re.test(lastPara))) {
    findings.push({ rule: "generic_closing", severity: "warn", message: "Ends with a generic engagement question/call-to-action.", excerpt: lastPara.slice(-140) });
  }
  if (ctx.recentConclusions?.length) {
    const sim = Math.max(0, ...ctx.recentConclusions.map((c) => textSimilarity(lastPara, c)));
    if (sim > 0.4) findings.push({ rule: "repetitive_conclusion", severity: "warn", message: "Conclusion is very similar to a recent post's conclusion." });
  }

  // Structural sameness against last 8 published posts
  if (ctx.recentPosts?.length) {
    const recentSlice = ctx.recentPosts.slice(0, 8);
    const currentStruct = extractPostStructure(content);
    const matchingPosts = recentSlice.filter((p) => countMatchingStructureTraits(currentStruct, extractPostStructure(p)) >= 3).length;
    if (matchingPosts >= 3) {
      findings.push({
        rule: "structural_sameness",
        severity: "warn",
        message: `Repeats the structural shape of ${matchingPosts} of your last ${recentSlice.length} published posts (opening pattern, numbered/arrow lines, closing question, paragraph count). Vary the structure.`,
      });
    }
  }

  // Exclamation marks
  const exclaims = (body.match(/!/g) ?? []).length;
  if (exclaims > 2) findings.push({ rule: "exclamations", severity: "warn", message: `${exclaims} exclamation marks — reads as hype.` });

  // Em dashes (common AI tell)
  if (/[—–]/.test(body)) {
    findings.push({ rule: "em_dash", severity: "warn", message: "Contains an em/en dash — replace with a comma, period, colon, or parentheses." });
  }

  // Spelled-out percentages (common LLM tell vs real practitioner writing)
  const spelledPct = body.match(
    /\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|\d+(?:\.\d+)?)([-\s](one|two|three|four|five|six|seven|eight|nine))?\s+percent\b/i,
  );
  if (spelledPct) {
    findings.push({ rule: "spelled_percent", severity: "warn", message: "Write percentages with digits and % (e.g. 66%), not spelled-out words.", excerpt: spelledPct[0] });
  }

  // Fabricated experience
  const hasContext = ctx.authorContext.trim().length > 0;
  for (const re of EXPERIENCE_PATTERNS) {
    const m = body.match(re);
    if (m && m.index !== undefined) {
      findings.push({
        rule: "personal_claim",
        severity: hasContext ? "warn" : "block",
        message: hasContext
          ? "First-person experience claim — confirm it is supported by your personal context/topic notes."
          : "First-person experience claim, but you have supplied no personal context. This would be fabricated.",
        excerpt: excerptAround(body, m.index),
      });
      break;
    }
  }

  // URLs: only dossier sources allowed
  const allowed = new Set(ctx.allowedUrls.map((u) => canonicalizeUrl(u)));
  for (const url of extractUrls(content)) {
    if (!allowed.has(canonicalizeUrl(url))) {
      findings.push({ rule: "unknown_url", severity: "block", message: "Contains a URL that is not one of the dossier's retrieved sources.", excerpt: url });
    }
  }

  // Plain-text @mentions don't create tags
  const atMention = body.match(/(^|\s)@[A-Z][\w.-]+/);
  if (atMention) {
    findings.push({ rule: "plain_mention", severity: "warn", message: "Plain-text @mentions do not create LinkedIn tags. Use the mention suggestions instead.", excerpt: atMention[0].trim() });
  }

  // Markdown leftovers
  if (/\*\*[^*]+\*\*|^#{1,6}\s|\[[^\]]+\]\(https?:/m.test(body)) {
    findings.push({ rule: "markdown", severity: "warn", message: "Contains Markdown, which LinkedIn will show literally." });
  }

  // Sensitive info
  for (const s of SENSITIVE_PATTERNS) {
    const m = body.match(s.re);
    if (m) findings.push({ rule: "sensitive_info", severity: s.severity, message: s.label, excerpt: m[0].slice(0, 60) });
  }

  return findings;
}

export function blockingFindings(findings: RuleFinding[]): RuleFinding[] {
  return findings.filter((f) => f.severity === "block");
}
