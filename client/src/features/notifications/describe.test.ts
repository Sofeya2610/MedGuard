import { describe, expect, it } from 'vitest';
import { INBOX_KINDS } from '@medguard/shared';
import { uk } from '@/i18n/uk';
import { en } from '@/i18n/en';
import type { InboxItem } from '@/shared/api/types';
import { describeInbox } from './describe';

const T = (dict: Record<string, string>) => (key: string, vars: Record<string, string | number> = {}) =>
  Object.entries(vars).reduce((s, [k, v]) => s.split(`{${k}}`).join(String(v)), dict[key] ?? `MISSING ${key}`);

const item = (kind: InboxItem['kind'], data: Partial<InboxItem['data']> = {}): InboxItem => ({
  id: '1', kind, createdAt: '2027-01-15T06:00:00Z', readAt: null, eventStatus: null, linkStatus: null,
  patient: kind.startsWith('care_') ? { id: 'p1', name: 'Олена', canOpen: true } : null,
  data: {
    drug: 'Аспірин', doseAmount: 1, doseUnit: 'табл.', plannedAt: '2027-01-15T06:00:00Z', takenAt: '2027-01-15T06:05:00Z', status: 'paused',
    endDate: '2027-01-14', prescriptionId: 'rx', caregiver: 'Іван', email: 'i@x.com', ...data,
  },
});

describe('describeInbox', () => {
  for (const [name, dict] of [['uk', uk], ['en', en]] as const) {
    it(`every kind has complete text (${name}) and never advises changing treatment (BR-03)`, () => {
      for (const kind of INBOX_KINDS) {
        const d = describeInbox(item(kind), T(dict) as never, 'Europe/Kyiv', name);
        expect(`${d.title} ${d.body}`, kind).not.toMatch(/MISSING|\{\w+\}/);
        expect(`${d.title} ${d.body}`, kind).not.toMatch(/припиніть|подвійн|змініть доз|stop taking|double/i);
        expect(d.href, kind).toMatch(/^\//);
      }
    });
  }

  it('shows the dose time in the reader’s zone and marks a late intake', () => {
    const t = T(uk) as never;
    expect(describeInbox(item('dose_upcoming'), t, 'Europe/Kyiv', 'uk').body).toBe('1 табл. о 08:00.');
    expect(describeInbox(item('care_taken'), t, 'Europe/Warsaw', 'uk').body).toContain('о 07:05');
    expect(describeInbox(item('care_taken', { late: true }), t, 'Europe/Kyiv', 'uk').body).toMatch(/із запізненням/);
  });

  it('a caregiver without history access is not sent to a closed page', () => {
    const n = { ...item('care_missed'), patient: { id: 'p1', name: 'Олена', canOpen: false } };
    expect(describeInbox(n, T(uk) as never, 'Europe/Kyiv', 'uk').href).toBe('/care');
  });
});
