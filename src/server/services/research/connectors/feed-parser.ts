import { XMLParser } from "fast-xml-parser";
import { normalizeWhitespace } from "@/lib/text";
import { htmlToText } from "../extract";

/** Parses RSS 2.0, RSS 1.0 (RDF) and Atom feeds into a uniform shape. */

export interface FeedEntry {
  title: string;
  link: string;
  published: string | null;
  authors: string[];
  summary: string;
  id: string | null;
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  textNodeName: "#text",
  removeNSPrefix: true,
  processEntities: true,
  htmlEntities: true,
  trimValues: true,
});

type Node = Record<string, unknown> | string | number | undefined | null;

function asArray<T>(v: T | T[] | undefined | null): T[] {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

function text(v: Node | Node[]): string {
  if (v === undefined || v === null) return "";
  if (Array.isArray(v)) return text(v[0]);
  if (typeof v === "string" || typeof v === "number") return String(v);
  const t = (v as Record<string, unknown>)["#text"];
  return t === undefined ? "" : String(t);
}

function toIso(v: string): string | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function atomLink(links: unknown): string {
  const arr = asArray(links as Record<string, string> | Record<string, string>[]);
  const alt = arr.find((l) => typeof l === "object" && (!l["@_rel"] || l["@_rel"] === "alternate"));
  const any = alt ?? arr[0];
  if (!any) return "";
  if (typeof any === "string") return any;
  return any["@_href"] ?? text(any as Node);
}

function cleanSummary(raw: string): string {
  return normalizeWhitespace(htmlToText(raw)).slice(0, 2000);
}

export function parseFeed(xml: string): FeedEntry[] {
  const doc = parser.parse(xml) as Record<string, Record<string, unknown>>;

  if (doc.rss) {
    const channel = doc.rss.channel as Record<string, unknown>;
    return asArray(channel?.item as Record<string, unknown>[]).map((it) => ({
      title: normalizeWhitespace(text(it.title as Node)),
      link: text(it.link as Node) || (typeof it.guid === "string" && /^https?:/.test(it.guid) ? it.guid : ""),
      published: toIso(text((it.pubDate ?? it.date ?? it.published) as Node)),
      authors: asArray((it.creator ?? it.author) as Node[]).map((a) => normalizeWhitespace(text(a))).filter(Boolean),
      summary: cleanSummary(text((it.description ?? it.encoded ?? "") as Node)),
      id: text(it.guid as Node) || null,
    }));
  }

  if (doc.feed) {
    return asArray(doc.feed.entry as Record<string, unknown>[]).map((it) => ({
      title: normalizeWhitespace(text(it.title as Node)),
      link: atomLink(it.link),
      published: toIso(text((it.published ?? it.updated) as Node)),
      authors: asArray(it.author as Record<string, unknown>[])
        .map((a) => normalizeWhitespace(text((a?.name ?? a) as Node)))
        .filter(Boolean),
      summary: cleanSummary(text((it.summary ?? it.content ?? "") as Node)),
      id: text(it.id as Node) || null,
    }));
  }

  if (doc.RDF) {
    return asArray(doc.RDF.item as Record<string, unknown>[]).map((it) => ({
      title: normalizeWhitespace(text(it.title as Node)),
      link: text(it.link as Node) || String((it as Record<string, unknown>)["@_about"] ?? ""),
      published: toIso(text((it.date ?? it.pubDate) as Node)),
      authors: asArray(it.creator as Node[]).map((a) => normalizeWhitespace(text(a))).filter(Boolean),
      summary: cleanSummary(text((it.description ?? "") as Node)),
      id: String((it as Record<string, unknown>)["@_about"] ?? "") || null,
    }));
  }

  throw new Error("Unrecognised feed format (expected RSS, RDF or Atom)");
}
