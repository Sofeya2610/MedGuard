import { describe, expect, it } from 'vitest';
import { occurrencesBetween } from './occurrences.js';

const TZ = 'Europe/Kyiv';
const iso = (ds: Date[]) => ds.map((d) => d.toISOString());
const daily = (t: string, extra = {}) => ({ timeOfDay: t, daysOfWeek: [1, 2, 3, 4, 5, 6, 7], tz: TZ, ...extra });
const R = { startDate: '2020-01-01' };

describe('occurrencesBetween (DST aware, Review Focus #1)', () => {
  it('winter: 08:00 and 20:00 over 2 days -> 06:00Z / 18:00Z', () => {
    const from = new Date('2027-01-15T00:00:00Z');
    const to = new Date('2027-01-17T00:00:00Z');
    const a = occurrencesBetween(daily('08:00'), from, to, R);
    const b = occurrencesBetween(daily('20:00'), from, to, R);
    expect(iso([...a, ...b].sort((x, y) => +x - +y))).toEqual([
      '2027-01-15T06:00:00.000Z', '2027-01-15T18:00:00.000Z', '2027-01-16T06:00:00.000Z', '2027-01-16T18:00:00.000Z',
    ]);
  });

  it('summer: 08:00 and 20:00 -> 05:00Z / 17:00Z', () => {
    const from = new Date('2027-07-15T00:00:00Z');
    const to = new Date('2027-07-17T00:00:00Z');
    expect(iso(occurrencesBetween(daily('08:00'), from, to, R))).toEqual(['2027-07-15T05:00:00.000Z', '2027-07-16T05:00:00.000Z']);
    expect(iso(occurrencesBetween(daily('20:00'), from, to, R))).toEqual(['2027-07-15T17:00:00.000Z', '2027-07-16T17:00:00.000Z']);
  });

  it('spring forward 2027-03-28: 03:30 does not exist -> exactly one occurrence that day at 04:30 local; neighbours unaffected', () => {
    const from = new Date('2027-03-26T12:00:00Z');
    const to = new Date('2027-03-30T12:00:00Z');
    const r = iso(occurrencesBetween(daily('03:30'), from, to, R));
    expect(r).toEqual([
      '2027-03-27T01:30:00.000Z', // 03:30 EET (UTC+2)
      '2027-03-28T01:30:00.000Z', // shifted to 04:30 EEST (UTC+3)
      '2027-03-29T00:30:00.000Z', // 03:30 EEST (UTC+3)
      '2027-03-30T00:30:00.000Z',
    ]);
  });

  it('autumn back 2027-10-31: 03:30 happens twice locally -> exactly ONE occurrence', () => {
    const from = new Date('2027-10-30T12:00:00Z');
    const to = new Date('2027-11-01T12:00:00Z');
    const r = occurrencesBetween(daily('03:30'), from, to, R);
    const oct31 = r.filter((d) => d.toISOString().startsWith('2027-10-31'));
    expect(oct31).toHaveLength(1);
    expect(r).toHaveLength(2); // Oct 31 and Nov 1
  });

  it('daysOfWeek [1,3,5] skips other days (2027-01-18 is Monday)', () => {
    const r = occurrencesBetween(daily('08:00', { daysOfWeek: [1, 3, 5] }), new Date('2027-01-18T00:00:00Z'), new Date('2027-01-25T00:00:00Z'), R);
    expect(iso(r)).toEqual(['2027-01-18T06:00:00.000Z', '2027-01-20T06:00:00.000Z', '2027-01-22T06:00:00.000Z']);
  });

  it('endDate and startDate are respected (local dates, inclusive)', () => {
    const r = occurrencesBetween(daily('08:00'), new Date('2027-01-10T00:00:00Z'), new Date('2027-01-20T00:00:00Z'), { startDate: '2027-01-12', endDate: '2027-01-14' });
    expect(iso(r)).toEqual(['2027-01-12T06:00:00.000Z', '2027-01-13T06:00:00.000Z', '2027-01-14T06:00:00.000Z']);
  });

  it('late local evening near midnight UTC is attributed to the right local date', () => {
    // 23:30 Kyiv in January = 21:30Z; range endDate is a LOCAL date
    const r = occurrencesBetween(daily('23:30'), new Date('2027-01-14T00:00:00Z'), new Date('2027-01-16T00:00:00Z'), { startDate: '2027-01-14', endDate: '2027-01-14' });
    expect(iso(r)).toEqual(['2027-01-14T21:30:00.000Z']);
  });

  it('from === to -> []; to < from -> []; half-open interval [from, to)', () => {
    const t = new Date('2027-01-15T06:00:00Z');
    expect(occurrencesBetween(daily('08:00'), t, t, R)).toEqual([]);
    expect(occurrencesBetween(daily('08:00'), new Date('2027-01-16T00:00:00Z'), t, R)).toEqual([]);
    expect(occurrencesBetween(daily('08:00'), t, new Date('2027-01-15T06:00:01Z'), R)).toHaveLength(1);
    expect(occurrencesBetween(daily('08:00'), new Date('2027-01-15T05:59:00Z'), t, R)).toHaveLength(0);
  });

  it('another zone (America/New_York) honours its own DST', () => {
    const r = occurrencesBetween({ timeOfDay: '08:00', daysOfWeek: [1, 2, 3, 4, 5, 6, 7], tz: 'America/New_York' }, new Date('2027-07-15T00:00:00Z'), new Date('2027-07-16T00:00:00Z'), R);
    expect(iso(r)).toEqual(['2027-07-15T12:00:00.000Z']);
  });
});
