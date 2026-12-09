import { truncate } from "@/lib/text";

/**
 * Splits a raw bulk paste of past LinkedIn posts into individual post bodies.
 * Individual LinkedIn posts use single blank lines between paragraphs, so single
 * blank lines are preserved inside each post. Posts are split by:
 *  1. Explicit divider lines (`---`, `===`, `***`), OR
 *  2. Explicit `Post 1:` / `# Post 1` headers on their own line, OR
 *  3. Two or more consecutive blank lines (`\n\n\n+`).
 */
export function parseBulkPastPosts(raw: string, minChars = 40): { title: string; content: string }[] {
  const normalized = raw.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];

  const dividerRe = /^\s*(?:-{3,}|={3,}|\*{3,})\s*$/m;
  const headerRe = /^\s*(?:#+\s*)?post\s+#?\d+\s*[:.-]?\s*$/im;

  let chunks: string[];
  if (dividerRe.test(normalized)) {
    chunks = normalized.split(dividerRe);
  } else if (headerRe.test(normalized)) {
    chunks = normalized.split(headerRe);
  } else if (/\n(?:[ \t]*\n){2,}/.test(normalized)) {
    chunks = normalized.split(/\n(?:[ \t]*\n){2,}/);
  } else {
    chunks = [normalized];
  }

  const seen = new Set<string>();
  const results: { title: string; content: string }[] = [];

  for (const chunk of chunks) {
    const cleaned = chunk.trim();
    if (cleaned.length < minChars) continue;
    const key = cleaned.replace(/\s+/g, " ").toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const firstLine = cleaned.split("\n").find((l) => l.trim())?.trim() ?? "Past post";
    results.push({
      title: truncate(firstLine, 64),
      content: cleaned.slice(0, 20000),
    });
    if (results.length >= 50) break;
  }

  return results;
}
