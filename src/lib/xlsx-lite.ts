import { unzipSync, strFromU8 } from "fflate";
import { XMLParser } from "fast-xml-parser";

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  trimValues: false,
  parseTagValue: false,
});

function toArray<T>(v: T | T[] | undefined | null): T[] {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

function colIndexFromRef(ref: string | undefined): number | null {
  if (!ref) return null;
  const m = ref.match(/^([A-Z]+)\d+$/i);
  if (!m) return null;
  const letters = m[1].toUpperCase();
  let col = 0;
  for (let i = 0; i < letters.length; i++) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return col - 1;
}

function extractTextNode(node: unknown): string {
  if (node === null || node === undefined) return "";
  if (typeof node === "string" || typeof node === "number" || typeof node === "boolean") return String(node);
  if (Array.isArray(node)) return node.map(extractTextNode).join("");
  if (typeof node === "object") {
    const obj = node as Record<string, unknown>;
    if ("#text" in obj) return extractTextNode(obj["#text"]);
    if ("t" in obj) return extractTextNode(obj.t);
    if ("r" in obj) return toArray(obj.r).map(extractTextNode).join("");
  }
  return "";
}

function normalizeZipPath(target: string): string {
  const clean = target.replace(/^\/+/, "");
  return clean.startsWith("xl/") ? clean : `xl/${clean}`;
}

/**
 * Minimal XLSX reader built on `fflate` + `fast-xml-parser`.
 * Returns a map of `sheetName -> string[][]`, preserving sparse column indices
 * via cell references (e.g. `A1`, `E2`) so side-by-side tables align cleanly.
 */
export function readXlsxSheets(bytes: Uint8Array): Record<string, string[][]> {
  const files = unzipSync(bytes);
  const readXml = (path: string): Record<string, unknown> | null => {
    const raw = files[path];
    if (!raw) return null;
    return parser.parse(strFromU8(raw)) as Record<string, unknown>;
  };

  // 1. Shared strings table (optional)
  const sharedStrings: string[] = [];
  const sstDoc = readXml("xl/sharedStrings.xml");
  const sst = sstDoc?.sst as Record<string, unknown> | undefined;
  for (const si of toArray(sst?.si)) {
    sharedStrings.push(extractTextNode(si));
  }

  // 2. Workbook sheet list + relationships
  const wbDoc = readXml("xl/workbook.xml");
  const wb = wbDoc?.workbook as Record<string, unknown> | undefined;
  const sheetsNode = wb?.sheets as Record<string, unknown> | undefined;
  const sheetEntries = toArray(sheetsNode?.sheet as Record<string, unknown>[] | Record<string, unknown> | undefined);

  const relsDoc = readXml("xl/_rels/workbook.xml.rels");
  const relsRoot = relsDoc?.Relationships as Record<string, unknown> | undefined;
  const relMap = new Map<string, string>();
  for (const rel of toArray(relsRoot?.Relationship as Record<string, unknown>[] | undefined)) {
    const id = String(rel["@_Id"] ?? "");
    const target = String(rel["@_Target"] ?? "");
    if (id && target) relMap.set(id, normalizeZipPath(target));
  }

  const result: Record<string, string[][]> = {};
  for (let idx = 0; idx < sheetEntries.length; idx++) {
    const s = sheetEntries[idx];
    const name = String(s["@_name"] ?? `Sheet${idx + 1}`);
    const rId = String(s["@_r:id"] ?? "");
    const sheetPath = (rId ? relMap.get(rId) : null) ?? `xl/worksheets/sheet${idx + 1}.xml`;
    const wsDoc = readXml(sheetPath);
    const ws = wsDoc?.worksheet as Record<string, unknown> | undefined;
    const sheetData = ws?.sheetData as Record<string, unknown> | undefined;
    const rawRows = toArray(sheetData?.row as Record<string, unknown>[] | undefined);

    const parsedRows: string[][] = [];
    for (const r of rawRows) {
      const cells = toArray(r.c as Record<string, unknown>[] | undefined);
      const rowValues: string[] = [];
      for (const c of cells) {
        const colIdx = colIndexFromRef(c["@_r"] ? String(c["@_r"]) : undefined) ?? rowValues.length;
        const cellType = c["@_t"] ? String(c["@_t"]) : "";
        let value = "";
        if (cellType === "s") {
          const sIdx = Number(extractTextNode(c.v));
          value = Number.isInteger(sIdx) && sIdx >= 0 ? (sharedStrings[sIdx] ?? "") : "";
        } else if (cellType === "inlineStr") {
          value = extractTextNode(c.is);
        } else if (c.v !== undefined) {
          value = extractTextNode(c.v);
        } else if (c.is !== undefined) {
          value = extractTextNode(c.is);
        }
        while (rowValues.length <= colIdx) rowValues.push("");
        rowValues[colIdx] = value.trim();
      }
      if (rowValues.some(Boolean)) parsedRows.push(rowValues);
    }
    result[name] = parsedRows;
  }

  return result;
}
