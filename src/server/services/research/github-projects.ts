import { localToUtc, ymdInTz } from "@/lib/dates";

export interface GitHubProjectRepo {
  owner: string;
  name: string;
  fullName: string;
  description: string;
  language: string | null;
  stars: number;
  htmlUrl: string;
  defaultBranch: string;
  pushedAt: string;
  isFork: boolean;
}

export interface ProjectSpotlightModule {
  path: string;
  codeExcerpt: string;
  blobUrl: string;
}

export interface ProjectSpotlightMaterial {
  repo: GitHubProjectRepo;
  readmeExcerpt: string;
  module: ProjectSpotlightModule;
  recentCommits: string[];
}

export interface CoveredProjectModule {
  repo: string; // e.g. "Adityavardhanjain/LinkAdin"
  modulePath: string; // e.g. "src/server/services/verification/rules.ts"
  createdAt: string;
}

const SOURCE_EXTENSIONS = /\.(ts|tsx|js|jsx|py|go|rs|java|cpp|c|h|sql)$/i;
const IGNORED_PATH =
  /(^|\/)(node_modules|dist|build|\.next|\.git|vendor|__pycache__|coverage|tests?|__tests__|spec|migrations|public|assets|fonts|icons|stubs)\/|\.(test|spec|d|min|config)\.[a-z]+$|(layout|loading|error|not-found|globals|eslint|postcss|tailwind|next\.config|vitest\.config|tsconfig)\./i;

function ghHeaders(token?: string | null): Record<string, string> {
  return {
    accept: "application/vnd.github+json",
    "user-agent": "LinkAdin-ProjectSpotlight/1.0",
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  };
}

function decodeBase64Content(b64: string): string {
  return Buffer.from(b64.replace(/\s+/g, ""), "base64").toString("utf8");
}

/**
 * Pure selector: picks the next public repository to spotlight (round-robin fewest
 * prior spotlights, then most recently pushed / highest stars).
 */
export function selectNextProjectRepo(
  repos: GitHubProjectRepo[],
  covered: CoveredProjectModule[],
  allowlist: string[] = [],
): GitHubProjectRepo | null {
  const allowSet = new Set(allowlist.map((s) => s.toLowerCase()));
  const eligible = repos.filter((r) => {
    if (allowSet.size > 0) {
      return allowSet.has(r.name.toLowerCase()) || allowSet.has(r.fullName.toLowerCase());
    }
    return !r.isFork;
  });
  if (!eligible.length) return null;

  const counts = new Map<string, number>();
  const lastAt = new Map<string, number>();
  for (const c of covered) {
    const k = c.repo.toLowerCase();
    counts.set(k, (counts.get(k) ?? 0) + 1);
    const t = new Date(c.createdAt).getTime();
    if (Number.isFinite(t) && t > (lastAt.get(k) ?? 0)) lastAt.set(k, t);
  }

  return [...eligible].sort((a, b) => {
    const ka = a.fullName.toLowerCase();
    const kb = b.fullName.toLowerCase();
    const countDiff = (counts.get(ka) ?? 0) - (counts.get(kb) ?? 0);
    if (countDiff !== 0) return countDiff;
    const lastDiff = (lastAt.get(ka) ?? 0) - (lastAt.get(kb) ?? 0);
    if (lastDiff !== 0) return lastDiff;
    const starDiff = b.stars - a.stars;
    if (starDiff !== 0) return starDiff;
    return new Date(b.pushedAt).getTime() - new Date(a.pushedAt).getTime();
  })[0];
}

/**
 * Pure selector: filters a repo's git tree to meaningful architectural/service modules
 * and picks one that hasn't been covered yet.
 */
export function pickSpotlightModulePath(
  treeEntries: { path: string; type: string; size?: number }[],
  coveredPathsForRepo: string[],
): string | null {
  const coveredSet = new Set(coveredPathsForRepo.map((p) => p.toLowerCase()));
  const candidates = treeEntries.filter((e) => {
    if (e.type !== "blob") return false;
    if (!SOURCE_EXTENSIONS.test(e.path)) return false;
    if (IGNORED_PATH.test(e.path)) return false;
    const sz = e.size ?? 0;
    if (sz < 600 || sz > 60_000) return false;
    return true;
  });

  if (!candidates.length) return null;

  const scorePath = (p: string, size = 0): number => {
    let s = 0;
    if (/\/(services|pipeline|engine|core|lib|server|graph|crawler|models|agents?)\//i.test(p)) s += 30;
    if (/^src\//i.test(p)) s += 10;
    if (size >= 1500 && size <= 16000) s += 15;
    if (/index\.(ts|js|py)$/i.test(p)) s -= 10;
    return s;
  };

  const uncovered = candidates.filter((c) => !coveredSet.has(c.path.toLowerCase()));
  const pool = uncovered.length > 0 ? uncovered : candidates;
  pool.sort((a, b) => scorePath(b.path, b.size) - scorePath(a.path, a.size));
  return pool[0]?.path ?? null;
}

/**
 * Computes the next upcoming Wednesday slot at `hour:minute` in `timeZone`
 * that is at least 30 minutes in the future.
 */
export function nextWednesdaySlot(now: Date, timeZone: string, hour = 10, minute = 0): Date {
  const hh = String(Math.min(23, Math.max(0, Math.round(hour)))).padStart(2, "0");
  const mm = String(Math.min(59, Math.max(0, Math.round(minute)))).padStart(2, "0");
  const todayYmd = ymdInTz(now, timeZone);
  const [y, m, d] = todayYmd.split("-").map(Number);

  for (let offset = 0; offset <= 14; offset++) {
    const dt = new Date(Date.UTC(y, m - 1, d + offset));
    const ymd = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
    const candidate = localToUtc(`${ymd}T${hh}:${mm}`, timeZone);
    if (candidate.getTime() < now.getTime() + 30 * 60_000) continue;
    const weekday = new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short" }).format(candidate);
    if (weekday === "Wed") return candidate;
  }
  return localToUtc(`${todayYmd}T${hh}:${mm}`, timeZone);
}

export async function fetchUserProjectRepos(
  username: string,
  opts: { token?: string | null; fetchImpl?: typeof fetch } = {},
): Promise<GitHubProjectRepo[]> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const res = await fetchImpl(
    `https://api.github.com/users/${encodeURIComponent(username)}/repos?type=owner&sort=pushed&per_page=30`,
    { headers: ghHeaders(opts.token), signal: AbortSignal.timeout(12000) },
  );
  if (!res.ok) throw new Error(`GitHub repos list returned ${res.status}`);
  const rows = (await res.json()) as Array<{
    name?: string;
    full_name?: string;
    description?: string | null;
    language?: string | null;
    stargazers_count?: number;
    html_url?: string;
    default_branch?: string;
    pushed_at?: string;
    fork?: boolean;
    archived?: boolean;
    disabled?: boolean;
    size?: number;
    owner?: { login?: string };
  }>;

  return rows
    .filter((r) => !r.archived && !r.disabled && (r.size ?? 0) > 10 && r.name && r.full_name && r.html_url)
    .map((r) => ({
      owner: r.owner?.login ?? username,
      name: r.name!,
      fullName: r.full_name!,
      description: (r.description ?? "").trim(),
      language: r.language ?? null,
      stars: r.stargazers_count ?? 0,
      htmlUrl: r.html_url!,
      defaultBranch: r.default_branch ?? "main",
      pushedAt: r.pushed_at ?? new Date().toISOString(),
      isFork: Boolean(r.fork),
    }));
}

export async function fetchRepoSpotlightMaterial(
  repo: GitHubProjectRepo,
  coveredPathsForRepo: string[],
  opts: { token?: string | null; fetchImpl?: typeof fetch } = {},
): Promise<ProjectSpotlightMaterial | null> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const headers = ghHeaders(opts.token);
  const base = `https://api.github.com/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}`;

  const [readmeRes, treeRes, commitsRes] = await Promise.all([
    fetchImpl(`${base}/readme`, { headers, signal: AbortSignal.timeout(10000) }).catch(() => null),
    fetchImpl(`${base}/git/trees/${encodeURIComponent(repo.defaultBranch)}?recursive=1`, {
      headers,
      signal: AbortSignal.timeout(12000),
    }).catch(() => null),
    fetchImpl(`${base}/commits?per_page=5`, { headers, signal: AbortSignal.timeout(10000) }).catch(() => null),
  ]);

  let readmeExcerpt = "";
  if (readmeRes?.ok) {
    const rj = (await readmeRes.json()) as { content?: string };
    if (rj.content) readmeExcerpt = decodeBase64Content(rj.content).slice(0, 4500);
  }

  let recentCommits: string[] = [];
  if (commitsRes?.ok) {
    const cj = (await commitsRes.json()) as Array<{ commit?: { message?: string } }>;
    recentCommits = cj
      .map((c) => (c.commit?.message ?? "").split("\n")[0].trim())
      .filter(Boolean)
      .slice(0, 5);
  }

  let selectedPath: string | null = null;
  if (treeRes?.ok) {
    const tj = (await treeRes.json()) as { tree?: { path: string; type: string; size?: number }[] };
    selectedPath = pickSpotlightModulePath(tj.tree ?? [], coveredPathsForRepo);
  }
  if (!selectedPath) return null;

  const encodedPath = selectedPath
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  const fileRes = await fetchImpl(`${base}/contents/${encodedPath}?ref=${encodeURIComponent(repo.defaultBranch)}`, {
    headers,
    signal: AbortSignal.timeout(10000),
  });
  if (!fileRes.ok) return null;
  const fj = (await fileRes.json()) as { content?: string; html_url?: string };
  if (!fj.content) return null;

  const codeExcerpt = decodeBase64Content(fj.content).slice(0, 5000);
  const blobUrl = fj.html_url || `${repo.htmlUrl}/blob/${repo.defaultBranch}/${selectedPath}`;

  return {
    repo,
    readmeExcerpt,
    module: {
      path: selectedPath,
      codeExcerpt,
      blobUrl,
    },
    recentCommits,
  };
}
