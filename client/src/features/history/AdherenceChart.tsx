import { cn } from '@/shared/lib/cn';
import { useI18n } from '@/i18n';
import { formatDate } from '@/shared/lib/dates';

export type DayBucket = { day: string; taken: number; late: number; skipped: number; missed: number; open: number };

const SEGMENTS = [
  { key: 'taken', cls: 'bg-burgundy', label: 'status.taken' },
  { key: 'late', cls: 'bg-rose', label: 'history.late' },
  { key: 'skipped', cls: 'bg-line-strong', label: 'status.skipped' },
  { key: 'missed', cls: '[background:repeating-linear-gradient(135deg,var(--color-burgundy)_0_2px,var(--color-rose-soft)_2px_5px)]', label: 'status.missed' },
  { key: 'open', cls: 'bg-surface shadow-[inset_0_0_0_1.5px_var(--color-line-strong)]', label: 'history.open' },
] as const;

/** Stacked bars per day. Decorative for AT: the same data is available as a table (view switch). */
export function AdherenceChart({ buckets }: { buckets: DayBucket[] }) {
  const { t, locale } = useI18n();
  const max = Math.max(1, ...buckets.map((b) => b.taken + b.late + b.skipped + b.missed + b.open));
  const every = buckets.length > 31 ? 30 : buckets.length > 8 ? 10 : 1;
  const empty = buckets.every((b) => b.taken + b.late + b.skipped + b.missed + b.open === 0);
  return (
    <div>
      <div className="relative h-52" aria-hidden>
        {[0.25, 0.5, 0.75, 1].map((f) => (
          <div key={f} className="absolute inset-x-0 border-t border-dashed border-line" style={{ bottom: `${f * 100}%` }} />
        ))}
        <div className={cn('absolute inset-0 flex items-end', buckets.length > 31 ? 'gap-px' : 'gap-1 sm:gap-1.5')}>
          {buckets.map((b) => {
            const total = b.taken + b.late + b.skipped + b.missed + b.open;
            return (
              <div key={b.day} className="group relative flex h-full min-w-0 flex-1 flex-col justify-end" title={`${b.day}: ${total}`}>
                <div className="flex flex-col-reverse overflow-hidden rounded-t-[4px]" style={{ height: `${(total / max) * 100}%` }}>
                  {SEGMENTS.map((s) => {
                    const v = b[s.key];
                    return v ? <div key={s.key} className={s.cls} style={{ height: `${(v / total) * 100}%` }} /> : null;
                  })}
                </div>
                {total === 0 && <div className="h-[3px] rounded-full bg-line" />}
              </div>
            );
          })}
        </div>
        {empty && (
          <p className="absolute inset-0 grid place-items-center text-[15px] text-ink-muted">{t('history.chartEmpty')}</p>
        )}
      </div>
      <div className="mt-2 flex" aria-hidden>
        {buckets.map((b, i) => (
          <span key={b.day} className="tabular min-w-0 flex-1 whitespace-nowrap text-center text-[11px] font-semibold text-ink-muted">
            {(buckets.length - 1 - i) % every === 0 ? formatDate(b.day, locale, { day: 'numeric', month: buckets.length > 8 ? 'short' : undefined, weekday: buckets.length <= 8 ? 'short' : undefined }) : ''}
          </span>
        ))}
      </div>
      <ul className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-[13px] font-medium text-ink-muted">
        {SEGMENTS.map((s) => (
          <li key={s.key} className="flex items-center gap-2">
            <span aria-hidden className={cn('size-3 rounded-[3px]', s.cls)} />
            {t(s.label)}
          </li>
        ))}
      </ul>
    </div>
  );
}
