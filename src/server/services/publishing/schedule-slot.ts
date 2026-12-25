import { localToUtc, ymdInTz } from "@/lib/dates";

/**
 * Picks the next optimal LinkedIn publishing slot in the user's timezone.
 *
 * Heuristics for technical/research LinkedIn audiences:
 * - Prefers Tue/Wed/Thu (days 2, 3, 4) for ≤ 3 posts/week; Mon–Fri for higher cadence.
 * - Uses the user's `defaultPublishHour` (default 09:00 local time — start-of-workday peak).
 * - Enforces minimum spacing between posts based on `targetPostsPerWeek`, considering
 *   both already-scheduled posts and recently published posts.
 * - Always schedules at least 30 minutes in the future so the user can review/move it.
 */

export interface OptimalSlotInput {
  now: Date;
  timeZone: string;
  defaultPublishHour: number;
  defaultPublishMinute?: number;
  targetPostsPerWeek: number;
  /** ISO timestamps of already-scheduled and recently-published posts to space around. */
  occupiedAt: string[];
}

function dayOfWeekInTz(date: Date, timeZone: string): number {
  const short = new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short" }).format(date);
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(short);
}

function addCalendarDays(ymd: string, days: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

export function nextOptimalSlot(input: OptimalSlotInput): Date {
  const { now, timeZone } = input;
  const hour = Math.min(23, Math.max(0, Math.round(input.defaultPublishHour)));
  const minute = Math.min(59, Math.max(0, Math.round(input.defaultPublishMinute ?? 0)));
  const perWeek = Math.max(1, input.targetPostsPerWeek || 2);

  // Preferred days of week: Tue/Wed/Thu for ≤2 posts/week; Mon/Wed/Fri for exactly 3
  // (Tue/Wed/Thu with a 36h gap only fits 2); Mon–Fri for 4–5; all days for 6+.
  const preferredDays =
    perWeek <= 2
      ? new Set([2, 3, 4])
      : perWeek === 3
        ? new Set([1, 3, 5])
        : perWeek <= 5
          ? new Set([1, 2, 3, 4, 5])
          : new Set([0, 1, 2, 3, 4, 5, 6]);

  // Minimum spacing in hours between posts (e.g. 2/week -> 48h, 3/week -> 36h, 4+/week -> 20h).
  const minGapMs = (perWeek <= 2 ? 48 : perWeek === 3 ? 36 : 20) * 3_600_000;
  const minLeadMs = 30 * 60_000;

  const occupied = input.occupiedAt
    .map((iso) => new Date(iso).getTime())
    .filter((t) => Number.isFinite(t));

  const todayYmd = ymdInTz(now, timeZone);
  const hh = String(hour).padStart(2, "0");
  const mm = String(minute).padStart(2, "0");

  // Search up to 60 days ahead for a preferred day with clean spacing.
  for (let offset = 0; offset < 60; offset++) {
    const ymd = addCalendarDays(todayYmd, offset);
    const candidate = localToUtc(`${ymd}T${hh}:${mm}`, timeZone);
    if (candidate.getTime() < now.getTime() + minLeadMs) continue;
    const dow = dayOfWeekInTz(candidate, timeZone);
    if (!preferredDays.has(dow)) continue;
    if (occupied.some((t) => Math.abs(candidate.getTime() - t) < minGapMs)) continue;
    return candidate;
  }

  // Fallback: next weekday at defaultPublishHour:defaultPublishMinute that isn't on the same day as an occupied slot.
  const occupiedDays = new Set(occupied.map((t) => ymdInTz(new Date(t), timeZone)));
  for (let offset = 1; offset < 90; offset++) {
    const ymd = addCalendarDays(todayYmd, offset);
    if (occupiedDays.has(ymd)) continue;
    const candidate = localToUtc(`${ymd}T${hh}:${mm}`, timeZone);
    const dow = dayOfWeekInTz(candidate, timeZone);
    if (dow === 0 || dow === 6) continue;
    return candidate;
  }

  return localToUtc(`${addCalendarDays(todayYmd, 1)}T${hh}:${mm}`, timeZone);
}
