import { DateTime } from 'luxon';

export type OccurrenceSchedule = { timeOfDay: string; daysOfWeek: number[]; tz: string };

/**
 * Planned UTC instants of a schedule in [fromUtc, toUtc). Wall-clock time in the schedule's IANA zone, so DST is honoured:
 *  - a local time skipped by the spring-forward gap is shifted forward (03:30 -> 04:30), never dropped;
 *  - a local time repeated by the autumn switch occurs exactly once (the first one).
 * `range` holds local calendar dates (inclusive).
 */
export function occurrencesBetween(
  s: OccurrenceSchedule,
  fromUtc: Date,
  toUtc: Date,
  range: { startDate: string; endDate?: string | null },
): Date[] {
  if (toUtc.getTime() <= fromUtc.getTime()) return [];
  const [hh, mm] = s.timeOfDay.split(':').map(Number) as [number, number];
  const days = new Set(s.daysOfWeek);
  const first = DateTime.fromMillis(fromUtc.getTime(), { zone: s.tz }).startOf('day').minus({ days: 1 });
  const last = DateTime.fromMillis(toUtc.getTime(), { zone: s.tz }).startOf('day').plus({ days: 1 });
  if (!first.isValid || !last.isValid) return [];
  const out: Date[] = [];
  for (let d = first; d <= last; d = d.plus({ days: 1 }).startOf('day')) {
    const iso = d.toISODate()!;
    if (iso < range.startDate || (range.endDate && iso > range.endDate)) continue;
    if (!days.has(d.weekday)) continue;
    const at = DateTime.fromObject({ year: d.year, month: d.month, day: d.day, hour: hh, minute: mm }, { zone: s.tz });
    const ms = at.toMillis();
    if (ms >= fromUtc.getTime() && ms < toUtc.getTime()) out.push(new Date(ms));
  }
  return out.sort((a, b) => a.getTime() - b.getTime());
}
