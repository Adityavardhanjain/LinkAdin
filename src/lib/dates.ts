/** Timezone-aware date helpers (server runs in UTC on Vercel). */

function offsetMs(date: Date, timeZone: string): number {
  const asTz = new Date(date.toLocaleString("en-US", { timeZone }));
  const asUtc = new Date(date.toLocaleString("en-US", { timeZone: "UTC" }));
  return asTz.getTime() - asUtc.getTime();
}

export function ymdInTz(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

/** UTC instant corresponding to 00:00 local time of `date` in `timeZone`. */
export function startOfDayInTz(date: Date, timeZone: string): Date {
  const [y, m, d] = ymdInTz(date, timeZone).split("-").map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d));
  return new Date(guess.getTime() - offsetMs(guess, timeZone));
}

/** Converts a local "YYYY-MM-DDTHH:mm" (in timeZone) to a UTC Date. */
export function localToUtc(local: string, timeZone: string): Date {
  const m = local.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) throw new Error("Invalid local datetime");
  const guess = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
  return new Date(guess.getTime() - offsetMs(guess, timeZone));
}

/** Formats a UTC instant as local "YYYY-MM-DDTHH:mm" for <input type="datetime-local">. */
export function utcToLocalInput(iso: string, timeZone: string): string {
  const d = new Date(iso);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

export function formatDate(iso: string | null | undefined, timeZone?: string, withTime = false): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-GB", {
    timeZone,
    day: "numeric",
    month: "short",
    year: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
  });
}

export function relativeTime(iso: string | null | undefined, now = new Date()): string {
  if (!iso) return "—";
  const diff = (now.getTime() - new Date(iso).getTime()) / 1000;
  const abs = Math.abs(diff);
  const fmt = (n: number, unit: string) => `${Math.round(n)} ${unit}${Math.round(n) === 1 ? "" : "s"}`;
  const s = abs < 60 ? "just now" : abs < 3600 ? fmt(abs / 60, "min") : abs < 86400 ? fmt(abs / 3600, "hour") : fmt(abs / 86400, "day");
  if (s === "just now") return s;
  return diff >= 0 ? `${s} ago` : `in ${s}`;
}

/** ISO timestamp `days` days before now (request-time helper for server components). */
export function daysAgoIso(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString();
}

/** Whole days from now until `iso` (negative if past). */
export function daysUntil(iso: string): number {
  return Math.floor((new Date(iso).getTime() - Date.now()) / 86_400_000);
}

export function addDaysIso(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString();
}
