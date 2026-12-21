import { Clock, Plus, Trash2 } from 'lucide-react';
import { cn } from '@/shared/lib/cn';
import { useI18n, type MessageKey } from '@/i18n';
import { Button } from '@/shared/ui/button';
import { Input } from '@/shared/ui/input';

export type ScheduleDraft = { timeOfDay: string; daysOfWeek: number[]; tz: string; graceMinutes: number };

export const DAYS = [1, 2, 3, 4, 5, 6, 7] as const;

export function scheduleErrors(rows: ScheduleDraft[]): Record<number, string> {
  const out: Record<number, string> = {};
  const seen = new Set<string>();
  rows.forEach((r, i) => {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(r.timeOfDay)) out[i] = 'time';
    else if (!r.daysOfWeek.length) out[i] = 'days';
    else if (!Number.isInteger(r.graceMinutes) || r.graceMinutes < 5 || r.graceMinutes > 720) out[i] = 'grace';
    else if (seen.has(r.timeOfDay)) out[i] = 'duplicate';
    seen.add(r.timeOfDay);
  });
  return out;
}

/** Times of day × week days × grace window; validated client-side with the same limits as the API (grace 5–720). */
export function ScheduleEditor({ value, onChange, tz, showErrors }: { value: ScheduleDraft[]; onChange: (v: ScheduleDraft[]) => void; tz: string; showErrors?: boolean }) {
  const { t } = useI18n();
  const errors = showErrors ? scheduleErrors(value) : {};
  const update = (i: number, patch: Partial<ScheduleDraft>) => onChange(value.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const add = () => {
    const last = value[value.length - 1];
    const next = last ? `${String((Number(last.timeOfDay.slice(0, 2)) + 6) % 24).padStart(2, '0')}:00` : '08:00';
    onChange([...value, { timeOfDay: next, daysOfWeek: [...DAYS], tz, graceMinutes: last?.graceMinutes ?? 60 }]);
  };
  return (
    <div className="space-y-3">
      {value.length === 0 && <p className="rounded-md bg-ivory px-4 py-3 text-[15px] text-ink-muted ring-1 ring-line">{t('schedule.empty')}</p>}
      {value.map((row, i) => (
        <fieldset
          key={i}
          className={cn('rounded-md bg-ivory/60 p-4 ring-1 ring-line', errors[i] && 'ring-rose bg-burgundy-50')}
          aria-describedby={errors[i] ? `sched-err-${i}` : undefined}
        >
          <legend className="sr-only">{t('schedule.row', { n: i + 1 })}</legend>
          <div className="flex flex-wrap items-end gap-3">
            <label className="block">
              <span className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold text-ink">
                <Clock className="size-4 text-burgundy" aria-hidden /> {t('schedule.time')}
              </span>
              <Input type="time" required value={row.timeOfDay} onChange={(e) => update(i, { timeOfDay: e.target.value })} className="tabular w-[132px]" />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-sm font-semibold text-ink">{t('schedule.grace')}</span>
              <div className="relative">
                <Input
                  type="number"
                  min={5}
                  max={720}
                  step={5}
                  value={row.graceMinutes}
                  onChange={(e) => update(i, { graceMinutes: Number(e.target.value) })}
                  className="tabular w-[132px] pr-12"
                />
                <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-sm text-ink-muted">{t('common.min')}</span>
              </div>
            </label>
            <Button type="button" variant="ghost" size="icon" className="ml-auto" onClick={() => onChange(value.filter((_, j) => j !== i))}>
              <Trash2 aria-hidden />
              <span className="sr-only">{t('schedule.remove', { time: row.timeOfDay })}</span>
            </Button>
          </div>
          <div className="mt-3">
            <span className="mb-1.5 block text-sm font-semibold text-ink">{t('schedule.days')}</span>
            <div className="flex flex-wrap gap-1.5">
              {DAYS.map((d) => {
                const on = row.daysOfWeek.includes(d);
                return (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={on}
                    onClick={() => update(i, { daysOfWeek: on ? row.daysOfWeek.filter((x) => x !== d) : [...row.daysOfWeek, d].sort() })}
                    className={cn(
                      'h-11 min-w-11 rounded-sm px-2 text-sm font-bold transition-colors',
                      on ? 'bg-burgundy text-surface' : 'bg-surface text-ink-muted ring-1 ring-line-strong hover:text-ink',
                    )}
                  >
                    {t(`day.short.${d}` as 'day.short.1')}
                  </button>
                );
              })}
            </div>
          </div>
          {errors[i] && (
            <p id={`sched-err-${i}`} role="alert" className="mt-2 text-sm font-medium text-burgundy">
              {t(`schedule.error.${errors[i]}` as 'schedule.error.time')}
            </p>
          )}
        </fieldset>
      ))}
      <Button type="button" variant="secondary" size="sm" onClick={add} disabled={value.length >= 12}>
        <Plus aria-hidden /> {t('schedule.add')}
      </Button>
      <p className="text-sm text-ink-muted">{t('schedule.tzNote', { tz })}</p>
    </div>
  );
}

export function describeDays(days: number[], t: (k: MessageKey) => string): string {
  if (days.length === 7) return t('day.everyday');
  return days.map((d) => t(`day.short.${d}` as MessageKey)).join(', ');
}
