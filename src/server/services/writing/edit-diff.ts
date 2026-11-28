import { normalizeForMatch } from "@/lib/text";

/**
 * Edit learning: records how the author changed a generated draft before
 * approving it. Word-level LCS diff; posts are short enough that O(n·m) is fine.
 */

export interface EditDiff {
  changed: boolean;
  generated_words: number;
  approved_words: number;
  length_ratio: number;
  similarity: number; // LCS words / max(len)
  removed_phrases: string[];
  added_phrases: string[];
  removed_question_ending: boolean;
  removed_emojis: number;
  removed_bullets: number;
  avg_sentence_words_before: number;
  avg_sentence_words_after: number;
}

const EMOJI_RE = /\p{Extended_Pictographic}/gu;

function words(s: string): string[] {
  return s.split(/\s+/).filter(Boolean);
}

function lcsMatrix(a: string[], b: string[]): Uint16Array[] {
  const m: Uint16Array[] = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      m[i][j] = a[i] === b[j] ? m[i + 1][j + 1] + 1 : Math.max(m[i + 1][j], m[i][j + 1]);
    }
  }
  return m;
}

function avgSentenceWords(s: string): number {
  const sentences = s.split(/(?<=[.!?])\s+/).filter((x) => x.trim().length > 0);
  if (!sentences.length) return 0;
  return Math.round((words(s).length / sentences.length) * 10) / 10;
}

function bodyOf(s: string): string {
  // Ignore the appended sources block when comparing.
  return s.split(/\n\s*Sources?:/)[0].trim();
}

export function computeEditDiff(generated: string, approved: string): EditDiff {
  const g = bodyOf(generated);
  const a = bodyOf(approved);
  const gw = words(g);
  const aw = words(a);
  const gn = gw.map((w) => normalizeForMatch(w));
  const an = aw.map((w) => normalizeForMatch(w));

  const removed: string[] = [];
  const added: string[] = [];
  let lcs = 0;
  if (gw.length * aw.length <= 4_000_000) {
    const m = lcsMatrix(gn, an);
    lcs = m[0][0];
    let i = 0;
    let j = 0;
    let rem: string[] = [];
    let add: string[] = [];
    const flush = () => {
      if (rem.length) removed.push(rem.join(" "));
      if (add.length) added.push(add.join(" "));
      rem = [];
      add = [];
    };
    while (i < gw.length && j < aw.length) {
      if (gn[i] === an[j]) {
        flush();
        i++;
        j++;
      } else if (m[i + 1][j] >= m[i][j + 1]) {
        rem.push(gw[i++]);
      } else {
        add.push(aw[j++]);
      }
    }
    while (i < gw.length) rem.push(gw[i++]);
    while (j < aw.length) add.push(aw[j++]);
    flush();
  }

  const lastPara = (s: string) => s.trim().split(/\n\s*\n/).pop()?.trim() ?? "";
  const bullets = (s: string) => (s.match(/^\s*([-•*▪●]|\d+[.)])\s+/gm) ?? []).length;

  return {
    changed: g.trim() !== a.trim(),
    generated_words: gw.length,
    approved_words: aw.length,
    length_ratio: gw.length ? Math.round((aw.length / gw.length) * 100) / 100 : 1,
    similarity: Math.max(gw.length, aw.length) ? Math.round((lcs / Math.max(gw.length, aw.length)) * 100) / 100 : 1,
    removed_phrases: removed.filter((p) => p.length <= 200).slice(0, 40),
    added_phrases: added.filter((p) => p.length <= 200).slice(0, 40),
    removed_question_ending: lastPara(g).endsWith("?") && !lastPara(a).endsWith("?"),
    removed_emojis: Math.max(0, (g.match(EMOJI_RE) ?? []).length - (a.match(EMOJI_RE) ?? []).length),
    removed_bullets: Math.max(0, bullets(g) - bullets(a)),
    avg_sentence_words_before: avgSentenceWords(g),
    avg_sentence_words_after: avgSentenceWords(a),
  };
}

/**
 * Finds short phrases the author removed repeatedly across edits — candidates
 * for the avoid list. Only 2–5 word phrases; requires ≥ minCount occurrences.
 */
export function aggregateRemovedPhrases(
  diffs: Pick<EditDiff, "removed_phrases">[],
  existingAvoid: string[],
  minCount = 2,
): { phrase: string; count: number }[] {
  const avoid = new Set(existingAvoid.map((p) => normalizeForMatch(p)));
  const counts = new Map<string, number>();
  for (const d of diffs) {
    const seen = new Set<string>();
    for (const p of d.removed_phrases) {
      const n = normalizeForMatch(p);
      const wc = n.split(" ").length;
      if (wc < 2 || wc > 5 || avoid.has(n) || seen.has(n)) continue;
      seen.add(n);
      counts.set(n, (counts.get(n) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .filter(([, c]) => c >= minCount)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 20)
    .map(([phrase, count]) => ({ phrase, count }));
}
