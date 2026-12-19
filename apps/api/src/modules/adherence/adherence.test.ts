import { describe, expect, it } from 'vitest';
import { INTAKE_STATUSES, type IntakeStatus } from '@medguard/shared';
import { computeAdherence, type AdherenceEvent } from './adherence.js';
import { TRANSITIONS, canTransition } from './state.js';

const ev = (day: number, status: IntakeStatus, over: Partial<AdherenceEvent> = {}): AdherenceEvent => ({
  plannedAt: new Date(Date.UTC(2027, 0, day, 6, 0, 0)),
  graceMinutes: 60,
  status,
  takenAt: status === 'taken' ? new Date(Date.UTC(2027, 0, day, 6, 5, 0)) : null,
  ...over,
});
const NOW = new Date('2027-02-01T00:00:00Z');

describe('state machine table', () => {
  const legal: [IntakeStatus, IntakeStatus][] = [
    ['planned', 'notified'], ['planned', 'taken'], ['planned', 'skipped'], ['planned', 'snoozed'], ['planned', 'missed'],
    ['notified', 'taken'], ['notified', 'snoozed'], ['notified', 'skipped'], ['notified', 'missed'],
    ['snoozed', 'notified'], ['snoozed', 'taken'], ['snoozed', 'skipped'], ['snoozed', 'missed'],
    ['missed', 'taken'],
  ];
  for (const from of INTAKE_STATUSES) {
    for (const to of INTAKE_STATUSES) {
      const ok = legal.some(([f, t]) => f === from && t === to);
      it(`${from} -> ${to} is ${ok ? 'legal' : 'illegal'}`, () => expect(canTransition(from, to)).toBe(ok));
    }
  }
  it('taken and skipped are terminal', () => {
    expect(TRANSITIONS.taken).toEqual([]);
    expect(TRANSITIONS.skipped).toEqual([]);
  });
});

describe('computeAdherence (spec §2.11.4)', () => {
  it('D=10, T=7, S=1 -> 7/9 = 77.78 %', () => {
    const events = [
      ...Array.from({ length: 7 }, (_, i) => ev(i + 1, 'taken')),
      ev(8, 'skipped'), ev(9, 'missed'), ev(10, 'missed'),
    ];
    const r = computeAdherence(events, NOW);
    expect(r).toMatchObject({ D: 10, T: 7, S: 1, late: 0, percent: 77.78 });
  });
  it('D − S = 0 -> null, not NaN', () => {
    expect(computeAdherence([], NOW).percent).toBeNull();
    expect(computeAdherence([ev(1, 'skipped')], NOW).percent).toBeNull();
  });
  it('late take is counted as late, not in T, and stays in D', () => {
    const lateTake = ev(1, 'taken', { takenAt: new Date(Date.UTC(2027, 0, 1, 9, 0, 0)) }); // 3 h after plan, grace 1 h
    const r = computeAdherence([lateTake, ev(2, 'taken')], NOW);
    expect(r).toMatchObject({ D: 2, T: 1, late: 1, percent: 50 });
  });
  it('events whose grace has not elapsed are excluded from D', () => {
    const open = ev(1, 'planned');
    const now = new Date(open.plannedAt.getTime() + 30 * 60_000); // inside grace
    expect(computeAdherence([open], now)).toMatchObject({ D: 0, percent: null });
    const after = new Date(open.plannedAt.getTime() + 61 * 60_000);
    expect(computeAdherence([open], after)).toMatchObject({ D: 1, T: 0, percent: 0 });
  });
  it('streak counts consecutive latest days with all doses taken/skipped; a missed day breaks it', () => {
    const events = [ev(1, 'taken'), ev(2, 'missed'), ev(3, 'taken'), ev(4, 'skipped'), ev(5, 'taken')];
    expect(computeAdherence(events, NOW).streakDays).toBe(3);
    expect(computeAdherence([ev(1, 'missed')], NOW).streakDays).toBe(0);
  });
  it('streak uses the supplied time zone for day boundaries', () => {
    // 23:30 Kyiv = 21:30Z on the 1st; 00:30 Kyiv on the 2nd = 22:30Z on the 1st -> two different local days
    const a: AdherenceEvent = { plannedAt: new Date('2027-01-01T21:30:00Z'), graceMinutes: 60, status: 'taken', takenAt: new Date('2027-01-01T21:31:00Z') };
    const b: AdherenceEvent = { plannedAt: new Date('2027-01-01T22:30:00Z'), graceMinutes: 60, status: 'taken', takenAt: new Date('2027-01-01T22:31:00Z') };
    expect(computeAdherence([a, b], NOW, 'Europe/Kyiv').streakDays).toBe(2);
    expect(computeAdherence([a, b], NOW, 'UTC').streakDays).toBe(1);
  });
});
