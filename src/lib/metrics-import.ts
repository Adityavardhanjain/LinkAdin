export interface ParsedPostMetricRow {
  postUrl: string;
  impressions: number | null;
  reactions: number | null;
  comments: number | null;
  reposts: number | null;
  membersReached: number | null;
  engagements: number | null;
}

function splitCsvLine(line: string, delim: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delim && !inQuotes) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

export function parseCsvRows(raw: string): string[][] {
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return [];
  const delim = lines[0].includes("\t") ? "\t" : ",";
  return lines.map((l) => splitCsvLine(l, delim));
}

function cleanInt(v: string | undefined): number | null {
  if (!v) return null;
  const cleaned = v.replace(/[, _"%]/g, "").trim();
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
}

function canonicalPostMetricKey(url: string): string {
  const digits = url.match(/(\d{15,22})/)?.[1];
  if (digits) return digits;
  return url.trim().replace(/\/+$/, "").toLowerCase();
}

/**
 * Extracts normalized metric rows from either LinkedIn's `.xlsx` "TOP POSTS" export
 * (which places side-by-side tables with multiple `Post URL` columns on one sheet)
 * or standard single-table CSV/TSV exports.
 */
export function extractPostMetricRows(rows: string[][]): ParsedPostMetricRow[] {
  if (!rows.length) return [];

  const headerIdx = rows.findIndex(
    (r) =>
      r.some((c) => /\b(post\s*url|url|link|urn)\b/i.test(c)) &&
      r.some((c) => /\b(impression|engagement|reaction|like|comment|repost|share|reach)/i.test(c)),
  );

  // Build column groups: each Post URL column owns metric columns up to the next Post URL column.
  type GroupCols = {
    colUrl: number;
    colImpr: number;
    colReact: number;
    colComm: number;
    colRepost: number;
    colReach: number;
    colEng: number;
  };
  const groups: GroupCols[] = [];

  if (headerIdx >= 0) {
    const h = rows[headerIdx].map((c) => c.trim().toLowerCase());
    const urlIndices: number[] = [];
    h.forEach((cell, idx) => {
      if (/\b(post\s*url|url|link|urn)\b/.test(cell)) urlIndices.push(idx);
    });

    for (let g = 0; g < urlIndices.length; g++) {
      const start = urlIndices[g];
      const end = g + 1 < urlIndices.length ? urlIndices[g + 1] : h.length;
      const findInRange = (re: RegExp): number => {
        for (let idx = start + 1; idx < end; idx++) {
          if (re.test(h[idx])) return idx;
        }
        return -1;
      };
      groups.push({
        colUrl: start,
        colImpr: findInRange(/impression/),
        colReact: findInRange(/reaction|like/),
        colComm: findInRange(/comment/),
        colRepost: findInRange(/repost|reshare|share/),
        colReach: findInRange(/member|reach|unique/),
        colEng: findInRange(/engagement/),
      });
    }
  } else {
    // Headerless CSV fallback: [url, impressions, reactions, comments, reposts]
    groups.push({ colUrl: 0, colImpr: 1, colReact: 2, colComm: 3, colRepost: 4, colReach: -1, colEng: -1 });
  }

  const byPostKey = new Map<string, ParsedPostMetricRow>();
  const dataStart = headerIdx >= 0 ? headerIdx + 1 : 0;

  for (let i = dataStart; i < rows.length; i++) {
    const r = rows[i];
    for (const grp of groups) {
      const urlCell = grp.colUrl >= 0 ? (r[grp.colUrl] ?? "").trim() : "";
      if (!urlCell) continue;
      if (!/\d{15,22}/.test(urlCell) && !urlCell.includes("linkedin.com")) continue;

      const impressions = grp.colImpr >= 0 ? cleanInt(r[grp.colImpr]) : null;
      const reactions = grp.colReact >= 0 ? cleanInt(r[grp.colReact]) : null;
      const comments = grp.colComm >= 0 ? cleanInt(r[grp.colComm]) : null;
      const reposts = grp.colRepost >= 0 ? cleanInt(r[grp.colRepost]) : null;
      const membersReached = grp.colReach >= 0 ? cleanInt(r[grp.colReach]) : null;
      const engagements = grp.colEng >= 0 ? cleanInt(r[grp.colEng]) : null;
      if ([impressions, reactions, comments, reposts, membersReached, engagements].every((x) => x === null)) continue;

      const key = canonicalPostMetricKey(urlCell);
      const prev = byPostKey.get(key);
      if (prev) {
        byPostKey.set(key, {
          postUrl: prev.postUrl.length >= urlCell.length ? prev.postUrl : urlCell,
          impressions: impressions ?? prev.impressions,
          reactions: reactions ?? prev.reactions,
          comments: comments ?? prev.comments,
          reposts: reposts ?? prev.reposts,
          membersReached: membersReached ?? prev.membersReached,
          engagements: engagements ?? prev.engagements,
        });
      } else {
        byPostKey.set(key, {
          postUrl: urlCell,
          impressions,
          reactions,
          comments,
          reposts,
          membersReached,
          engagements,
        });
      }
    }
  }

  return [...byPostKey.values()];
}
