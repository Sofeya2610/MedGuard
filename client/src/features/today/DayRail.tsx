import { useEffect, useState } from 'react';
import type { IntakeEvent } from '@/shared/api/types';
import { cn } from '@/shared/lib/cn';
import { useI18n } from '@/i18n';
import { formatTime, minutesOfDay } from '@/shared/lib/dates';
import { STATUS_META } from './status';

const DAY = 24 * 60;

function capsuleClass(e: Pick<IntakeEvent, 'status' | 'overdue'>): string {
  switch (e.status) {
    case 'taken':
      return 'bg-burgundy shadow-[0_2px_6px_rgb(118_45_69/0.35)]';
    case 'missed':
      return 'shadow-[inset_0_0_0_2px_var(--color-burgundy)] [background:repeating-linear-gradient(135deg,var(--color-surface)_0_3px,var(--color-rose)_3px_5px)]';
    case 'skipped':
      return 'bg-line-strong';
    case 'snoozed':
      return 'bg-caution-soft shadow-[inset_0_0_0_2px_var(--color-caution)]';
    default:
      return e.overdue
        ? 'shadow-[inset_0_0_0_2px_var(--color-burgundy),0_0_0_4px_color-mix(in_oklab,var(--color-rose)_70%,transparent)] [background:linear-gradient(90deg,var(--color-rose)_0_50%,var(--color-surface)_50%_100%)]'
        : 'shadow-[inset_0_0_0_2px_var(--color-burgundy)] [background:linear-gradient(90deg,var(--color-rose)_0_50%,var(--color-surface)_50%_100%)]';
  }
}

function Capsule({ e }: { e: Pick<IntakeEvent, 'status' | 'overdue'> }) {
  return <span aria-hidden className={cn('block h-[14px] w-[30px] rounded-full transition-transform group-hover:scale-110', capsuleClass(e))} />;
}

/**
 * The day as one line: every dose sits at its local time, the needle marks “now”.
 * A text list (sr-only) carries the same information for assistive technology.
 */
export function DayRail({ events, tz }: { events: IntakeEvent[]; tz: string }) {
  const { t, locale } = useI18n();
  const [now, setNow] = useState(() => new Date().toISOString());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date().toISOString()), 60_000);
    return () => clearInterval(id);
  }, []);
  const nowMin = minutesOfDay(now, tz);
  const pos = (m: number) => `${(m / DAY) * 100}%`;

  return (
    <div className="relative">
      <div className="relative h-[92px]">
        {/* elapsed part of the day */}
        <div
          aria-hidden
          className="absolute left-0 top-[38px] h-[16px] rounded-l-full bg-[repeating-linear-gradient(90deg,var(--color-rose-soft)_0_1px,transparent_1px_6px)]"
          style={{ width: pos(nowMin) }}
        />
        {/* the rail */}
        <div aria-hidden className="absolute inset-x-0 top-[45px] h-[2px] rounded-full bg-line-strong" />
        {/* hour ticks */}
        {Array.from({ length: 25 }, (_, h) => (
          <span
            key={h}
            aria-hidden
            className={cn('absolute top-[40px] w-px -translate-x-1/2 bg-line-strong', h % 6 === 0 ? 'h-[12px]' : 'h-[6px] translate-y-[3px] opacity-70')}
            style={{ left: pos(h * 60) }}
          />
        ))}
        {[0, 6, 12, 18, 24].map((h) => (
          <span
            key={h}
            aria-hidden
            className={cn('tabular absolute top-[66px] text-[12px] font-semibold text-ink-muted', h === 0 ? '' : h === 24 ? '-translate-x-full' : '-translate-x-1/2')}
            style={{ left: pos(h * 60) }}
          >
            {String(h).padStart(2, '0')}:00
          </span>
        ))}
        {/* now needle */}
        <div aria-hidden className="absolute top-[6px] flex -translate-x-1/2 flex-col items-center" style={{ left: pos(nowMin) }}>
          <span className="tabular rounded-xs bg-burgundy px-1.5 py-px text-[11px] font-bold text-surface">{formatTime(now, tz, locale)}</span>
          <span className="h-[34px] w-[2px] bg-burgundy" />
          <span className="size-[7px] -translate-y-[1px] rounded-full bg-burgundy" />
        </div>
        {/* doses */}
        {events.map((e) => {
          const m = minutesOfDay(e.plannedAt, tz);
          return (
            <span
              key={e.id}
              title={`${formatTime(e.plannedAt, tz, locale)} ${e.drug.name}: ${t(STATUS_META[e.status].label)}`}
              className="group absolute top-[39px] -translate-x-1/2"
              style={{ left: pos(m) }}
            >
              <Capsule e={e} />
            </span>
          );
        })}
      </div>

      <ul className="sr-only">
        {events.map((e) => (
          <li key={e.id}>
            {formatTime(e.plannedAt, tz, locale)} {e.drug.name}: {t(STATUS_META[e.status].label)}
          </li>
        ))}
      </ul>

      <ul aria-hidden className="mt-1 flex flex-wrap gap-x-5 gap-y-2 text-[13px] font-medium text-ink-muted">
        {(
          [
            ['taken', 'rail.legend.taken'],
            ['planned', 'rail.legend.planned'],
            ['missed', 'rail.legend.missed'],
            ['skipped', 'rail.legend.skipped'],
          ] as const
        ).map(([s, label]) => (
          <li key={s} className="flex items-center gap-2">
            <Capsule e={{ status: s, overdue: false }} />
            {t(label)}
          </li>
        ))}
      </ul>
    </div>
  );
}
