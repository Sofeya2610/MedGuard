import { DateTime } from 'luxon';
import type { IntakeStatus } from '@medguard/shared';

export type AdherenceEvent = { plannedAt: Date; graceMinutes: number; status: IntakeStatus; takenAt?: Date | null };
export type AdherenceResult = { percent: number | null; D: number; T: number; S: number; late: number; streakDays: number };

const graceEnd = (e: AdherenceEvent) => e.plannedAt.getTime() + e.graceMinutes * 60_000;
const isOpen = (s: IntakeStatus) => s === 'planned' || s === 'notified' || s === 'snoozed';

/**
 * Adherence = T / (D − S) × 100 % (spec §2.11.4).
 *  D = scheduled doses whose grace window has ended (or that are already closed),
 *  T = taken within the grace window, S = skipped, late = taken after the grace window (not counted in T).
 * Open events whose grace has not elapsed yet are excluded from D. D − S = 0 → percent is null (never NaN).
 */
export function computeAdherence(events: AdherenceEvent[], now: Date, tz = 'UTC'): AdherenceResult {
  const counted = events.filter((e) => !(isOpen(e.status) && graceEnd(e) > now.getTime()));
  let T = 0;
  let S = 0;
  let late = 0;
  for (const e of counted) {
    if (e.status === 'skipped') S++;
    else if (e.status === 'taken') {
      if (e.takenAt && e.takenAt.getTime() > graceEnd(e)) late++;
      else T++;
    }
  }
  const D = counted.length;
  const denom = D - S;
  const percent = denom > 0 ? Math.round((T / denom) * 10000) / 100 : null;
  return { percent, D, T, S, late, streakDays: streak(counted, tz) };
}

/** Consecutive most-recent days (that have counted events) on which every dose was taken or skipped. */
function streak(counted: AdherenceEvent[], tz: string): number {
  const byDay = new Map<string, boolean>();
  for (const e of counted) {
    const day = DateTime.fromMillis(e.plannedAt.getTime(), { zone: tz }).toISODate()!;
    const ok = e.status === 'taken' || e.status === 'skipped';
    byDay.set(day, (byDay.get(day) ?? true) && ok);
  }
  let n = 0;
  for (const day of [...byDay.keys()].sort().reverse()) {
    if (!byDay.get(day)) break;
    n++;
  }
  return n;
}
