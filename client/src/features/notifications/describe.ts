import { AlarmClock, Bell, BellRing, CalendarOff, CircleCheck, CircleSlash, CircleX, Pill, UserCheck, UserMinus, UserPlus, type LucideIcon } from 'lucide-react';
import type { MessageKey } from '@/i18n';
import type { InboxItem } from '@/shared/api/types';
import { formatDate, formatTime, type Locale } from '@/shared/lib/dates';

type T = (key: MessageKey, vars?: Record<string, string | number>) => string;
export type Tone = 'ok' | 'alert' | 'neutral';
export type Described = { title: string; body: string; icon: LucideIcon; tone: Tone; href: string };

const LOOK: Record<InboxItem['kind'], { icon: LucideIcon; tone: Tone }> = {
  dose_upcoming: { icon: Bell, tone: 'neutral' },
  dose_due: { icon: BellRing, tone: 'alert' },
  dose_last_call: { icon: AlarmClock, tone: 'alert' },
  dose_missed: { icon: CircleX, tone: 'alert' },
  course_ended: { icon: CalendarOff, tone: 'neutral' },
  care_taken: { icon: CircleCheck, tone: 'ok' },
  care_skipped: { icon: CircleSlash, tone: 'neutral' },
  care_missed: { icon: CircleX, tone: 'alert' },
  care_course: { icon: Pill, tone: 'neutral' },
  care_invite: { icon: UserPlus, tone: 'alert' },
  care_revoked: { icon: UserMinus, tone: 'neutral' },
  link_accepted: { icon: UserCheck, tone: 'ok' },
  link_declined: { icon: UserMinus, tone: 'neutral' },
  link_left: { icon: UserMinus, tone: 'neutral' },
};

/** Turns a stored fact into text in the reader's language and time zone. */
export function describeInbox(n: InboxItem, t: T, tz: string, locale: Locale): Described {
  const d = n.data;
  const vars = {
    name: n.patient?.name ?? '',
    drug: d.drug ?? '',
    dose: `${d.doseAmount ?? ''} ${d.doseUnit ?? ''}`.trim(),
    time: d.plannedAt ? formatTime(d.plannedAt, tz, locale) : '',
    taken: d.takenAt ? formatTime(d.takenAt, tz, locale) : '',
    date: d.endDate ? formatDate(d.endDate, locale) : '',
    caregiver: d.caregiver ?? '',
    email: d.email ?? '',
  };
  const title: MessageKey = n.kind === 'care_course' ? `notif.care_course.${d.status ?? 'active'}` : `notif.${n.kind}.title`;
  const body: MessageKey = n.kind === 'dose_due' && d.repeated ? 'notif.dose_due.repeated' : n.kind === 'care_taken' && d.late ? 'notif.care_taken.late' : `notif.${n.kind}.body`;
  const href = n.kind.startsWith('dose_')
    ? '/today'
    : n.kind === 'course_ended'
      ? `/course/${d.prescriptionId}`
      : n.patient?.canOpen
        ? `/care/patients/${n.patient.id}`
        : '/care';
  return { title: t(title, vars), body: t(body, vars), href, ...LOOK[n.kind] };
}
