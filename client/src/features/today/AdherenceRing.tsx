import { cn } from '@/shared/lib/cn';
import { useI18n } from '@/i18n';
import type { Adherence } from '@/shared/api/types';

/** Adherence = T / (D − S). Shows “—” when there is nothing to count yet (percent === null). */
export function AdherenceRing({ data, size = 132, className }: { data?: Adherence; size?: number; className?: string }) {
  const { t } = useI18n();
  const pct = data?.percent ?? null;
  const r = size / 2 - 9;
  const c = 2 * Math.PI * r;
  const frac = pct === null ? 0 : Math.max(0, Math.min(100, pct)) / 100;
  return (
    <figure className={cn('relative shrink-0', className)} style={{ width: size, height: size }}>
      <svg viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--color-ivory-deep)" strokeWidth="9" />
        {pct !== null && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke="var(--color-burgundy)"
            strokeWidth="9"
            strokeLinecap="round"
            strokeDasharray={c}
            strokeDashoffset={c * (1 - frac)}
            className="transition-[stroke-dashoffset] duration-700 ease-[var(--ease-out-soft)]"
          />
        )}
      </svg>
      <figcaption className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="tabular text-[30px] font-bold leading-none tracking-[-0.03em] text-ink">
          {pct === null ? '—' : `${Math.round(pct)}%`}
        </span>
        <span className="mt-1 text-[12px] font-semibold text-ink-muted">{t('adherence.label')}</span>
      </figcaption>
    </figure>
  );
}
