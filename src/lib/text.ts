/** Pure text utilities shared by dedup, scoring and verification. No I/O. */

const STOPWORDS = new Set(
  (
    "a an and are as at be been being but by can could did do does for from had has have how i if in into is it its " +
    "just more most new not of on or our out over so than that the their them then there these they this those to " +
    "up via was we were what when which who why will with you your about after all also any between both each few " +
    "here may might much no now only other own same should some such too under very while would toward towards using " +
    "use used based paper study approach towards beyond"
  ).split(/\s+/),
);

export function normalizeWhitespace(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

/** Lowercase, strip diacritics & punctuation. Keeps alphanumerics, hyphens joined. */
export function normalizeForMatch(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[\u2018\u2019\u201C\u201D]/g, "'")
    .replace(/[^a-z0-9'\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stem(token: string): string {
  if (token.length > 4 && token.endsWith("ies")) return token.slice(0, -3) + "y";
  if (token.length > 3 && token.endsWith("es") && /(sses|xes|ches|shes)$/.test(token)) return token.slice(0, -2);
  if (token.length > 3 && token.endsWith("s") && !token.endsWith("ss")) return token.slice(0, -1);
  return token;
}

export function tokenize(s: string, { keepStopwords = false } = {}): string[] {
  return normalizeForMatch(s)
    .replace(/-/g, " ")
    .split(" ")
    .map((t) => t.replace(/^'+|'+$/g, ""))
    .filter((t) => t.length > 1 && (keepStopwords || !STOPWORDS.has(t)))
    .map(stem);
}

export function jaccard<T>(a: Set<T>, b: Set<T>): number {
  if (a.size === 0 && b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

/** Overlap coefficient: |A∩B| / min(|A|,|B|). Catches "same story, shorter headline". */
export function containment<T>(a: Set<T>, b: Set<T>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / Math.min(a.size, b.size);
}

export function shingles(tokens: string[], n: number): Set<string> {
  const out = new Set<string>();
  if (tokens.length < n) {
    if (tokens.length) out.add(tokens.join(" "));
    return out;
  }
  for (let i = 0; i <= tokens.length - n; i++) out.add(tokens.slice(i, i + n).join(" "));
  return out;
}

/** Title similarity in [0,1]: blend of token Jaccard, containment and bigram overlap. */
export function titleSimilarity(a: string, b: string): number {
  const ta = tokenize(a);
  const tb = tokenize(b);
  if (!ta.length || !tb.length) return 0;
  const sa = new Set(ta);
  const sb = new Set(tb);
  const j = jaccard(sa, sb);
  const c = Math.min(sa.size, sb.size) >= 3 ? containment(sa, sb) : j;
  const bi = jaccard(shingles(ta, 2), shingles(tb, 2));
  return Math.min(1, 0.45 * j + 0.35 * c + 0.2 * bi);
}

/** Body-text similarity in [0,1] using word 3-gram shingles. */
export function textSimilarity(a: string, b: string): number {
  const ta = tokenize(a);
  const tb = tokenize(b);
  if (ta.length < 3 || tb.length < 3) return titleSimilarity(a, b);
  return jaccard(shingles(ta, 3), shingles(tb, 3));
}

/** Whole-word / whole-phrase containment, case-insensitive. */
export function containsPhrase(haystack: string, phrase: string): boolean {
  const h = ` ${normalizeForMatch(haystack).replace(/-/g, " ")} `;
  const p = normalizeForMatch(phrase).replace(/-/g, " ");
  if (!p) return false;
  return h.includes(` ${p} `);
}

export function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  return s.slice(0, Math.max(0, max - 1)).trimEnd() + "…";
}

export function countWords(s: string): number {
  const m = s.trim().match(/\S+/g);
  return m ? m.length : 0;
}

export function splitSentences(s: string): string[] {
  return s
    .replace(/\n+/g, " ")
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/)
    .map((x) => x.trim())
    .filter(Boolean);
}

export function extractUrls(s: string): string[] {
  const m = s.match(/https?:\/\/[^\s<>"')\]]+/g) ?? [];
  return [...new Set(m.map((u) => u.replace(/[.,;:!?]+$/, "")))];
}
