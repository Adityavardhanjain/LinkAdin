/**
 * Composition of the final post and conversion to LinkedIn's "little text format"
 * (https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/little-text-format).
 *
 * - Reserved characters  | { } @ [ ] ( ) < > # \ * _ ~  must be backslash-escaped in plain text.
 * - Hashtags use the HashtagTemplate:  {hashtag|\#|Tag}
 * - Mentions use the MentionElement:   @[Display Name](urn:li:organization:123)
 *   Only entities with a VERIFIED URN are ever turned into mentions. Plain-text
 *   "@Name" never creates a tag, so we never emit it.
 */

const RESERVED = /[|{}@[\]()<>#\\*_~]/g;

export function escapeLittleText(text: string): string {
  return text.replace(RESERVED, (c) => `\\${c}`);
}

export interface ComposeMention {
  name: string;
  urn: string;
}

const URN_RE = /^urn:li:(person|organization):[A-Za-z0-9_-]+$/;

/** The exact human-readable text that will be published (and that approval hashes cover). */
export function composeFinalPost(content: string, hashtags: string[]): string {
  const body = content.replace(/\r\n/g, "\n").trim();
  const tags = [...new Set(hashtags.map((t) => t.replace(/^[#＃]/, "").trim()).filter((t) => /^[A-Za-z][A-Za-z0-9]{1,49}$/.test(t)))];
  if (!tags.length) return body;
  const existing = new Set((body.match(/(?:^|\s)#([A-Za-z][A-Za-z0-9]*)/g) ?? []).map((m) => m.trim().slice(1).toLowerCase()));
  const toAdd = tags.filter((t) => !existing.has(t.toLowerCase()));
  if (!toAdd.length) return body;
  return `${body}\n\n${toAdd.map((t) => `#${t}`).join(" ")}`;
}

interface Span {
  start: number;
  end: number;
  render: string;
}

/**
 * Converts the composed plain-text post into little-text commentary.
 * Mentions replace the FIRST whole-word occurrence of the entity's name.
 */
export function toLittleText(finalText: string, mentions: ComposeMention[]): { commentary: string; linkedMentions: string[]; unplacedMentions: string[] } {
  const spans: Span[] = [];
  const overlaps = (s: number, e: number) => spans.some((x) => s < x.end && e > x.start);

  for (const m of /(^|\s)#([A-Za-z][A-Za-z0-9_]*)/g[Symbol.matchAll](finalText)) {
    const start = (m.index ?? 0) + m[1].length;
    const end = start + 1 + m[2].length;
    spans.push({ start, end, render: `{hashtag|\\#|${m[2]}}` });
  }

  const linked: string[] = [];
  const unplaced: string[] = [];
  for (const mention of mentions) {
    if (!URN_RE.test(mention.urn) || !mention.name.trim()) {
      unplaced.push(mention.name);
      continue;
    }
    const escapedName = mention.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(^|[^\\p{L}\\p{N}])(${escapedName})(?![\\p{L}\\p{N}])`, "gu");
    let placed = false;
    for (const m of finalText.matchAll(re)) {
      const start = (m.index ?? 0) + m[1].length;
      const end = start + m[2].length;
      // Do not place a mention inside the URL/sources block or overlapping a hashtag.
      const lineStart = finalText.lastIndexOf("\n", start) + 1;
      const line = finalText.slice(lineStart, finalText.indexOf("\n", start) === -1 ? undefined : finalText.indexOf("\n", start));
      if (overlaps(start, end) || /https?:\/\//.test(line)) continue;
      spans.push({ start, end, render: `@[${escapeLittleText(m[2])}](${mention.urn})` });
      linked.push(mention.name);
      placed = true;
      break;
    }
    if (!placed) unplaced.push(mention.name);
  }

  spans.sort((a, b) => a.start - b.start);
  let out = "";
  let pos = 0;
  for (const s of spans) {
    out += escapeLittleText(finalText.slice(pos, s.start)) + s.render;
    pos = s.end;
  }
  out += escapeLittleText(finalText.slice(pos));
  return { commentary: out, linkedMentions: linked, unplacedMentions: unplaced };
}
