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
