import type { IntakeStatus } from '@medguard/shared';

/** Intake event state machine (spec §2.4.4). taken/skipped are terminal; missed may still become taken (late). */
export const TRANSITIONS: Record<IntakeStatus, IntakeStatus[]> = {
  planned: ['notified', 'taken', 'skipped', 'snoozed', 'missed'],
  notified: ['taken', 'snoozed', 'skipped', 'missed'],
  snoozed: ['notified', 'taken', 'skipped', 'missed'],
  missed: ['taken'],
  taken: [],
  skipped: [],
};

export const canTransition = (from: IntakeStatus, to: IntakeStatus): boolean => TRANSITIONS[from].includes(to);
export const OPEN: IntakeStatus[] = ['planned', 'notified', 'snoozed'];

/** After a snoozed reminder fires again the patient still has this long to mark the dose. */
export const SNOOZE_GRACE_MIN = 30;
/** Repeated snoozing can extend the window by at most this much. */
export const MAX_EXTENSION_MIN = 120;

/**
 * The moment an open dose becomes missed. Snoozing extends the window: a dose postponed to 09:10 must not be
 * declared missed (and reported to the caregiver) at 09:00.
 */
export function deadlineMs(e: { planned_at: string; grace_minutes: number; snoozed_until: string | null }): number {
  const base = new Date(e.planned_at).getTime() + e.grace_minutes * 60_000;
  if (!e.snoozed_until) return base;
  const extended = new Date(e.snoozed_until).getTime() + SNOOZE_GRACE_MIN * 60_000;
  return Math.min(Math.max(base, extended), base + MAX_EXTENSION_MIN * 60_000);
}
