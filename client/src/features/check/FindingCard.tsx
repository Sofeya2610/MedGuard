import { Check, Link2 } from 'lucide-react';
import type { Finding } from '@medguard/shared';
import { cn } from '@/shared/lib/cn';
import { useI18n } from '@/i18n';
import { formatDate } from '@/shared/lib/dates';
import { Button } from '@/shared/ui/button';
import { Checkbox } from '@/shared/ui/controls';
import { SeverityBadge } from './SeverityBadge';

type Props = {
  finding: Finding;
  drugName: (id?: number) => string | undefined;
  /** preview mode: a checkbox the user must tick for major findings (BR-02) */
  acknowledged?: boolean;
  onAcknowledgeChange?: (v: boolean) => void;
  /** stored mode: acknowledge on the server */
  onAcknowledge?: () => void;
  acknowledging?: boolean;
};

const RAIL: Record<Finding['severity'], string> = {
  major: 'before:bg-burgundy',
  moderate: 'before:bg-caution',
  minor: 'before:bg-line-strong',
  unknown: 'before:bg-[repeating-linear-gradient(180deg,var(--color-line-strong)_0_6px,transparent_6px_10px)]',
};

export function FindingCard({ finding: f, drugName, acknowledged, onAcknowledgeChange, onAcknowledge, acknowledging }: Props) {
  const { t, locale } = useI18n();
  const names = [drugName(f.drugA), drugName(f.drugB)].filter(Boolean) as string[];
  const isMajor = f.severity === 'major';
  return (
    <article
      className={cn(
        'relative overflow-hidden rounded-md bg-surface py-4 pl-5 pr-4 ring-1 ring-ink/[0.07] before:absolute before:inset-y-0 before:left-0 before:w-1 sm:pl-6 sm:pr-5',
        RAIL[f.severity],
        isMajor && 'ring-rose',
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <SeverityBadge level={f.severity} size="sm" />
        <span className="text-[13px] font-semibold text-ink-muted">{t(`finding.kind.${f.kind}`)}</span>
      </div>
      {names.length > 0 && (
        <p className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[15px] font-bold text-ink">
          {names.map((n, i) => (
            <span key={n + i} className="inline-flex items-center gap-1.5">
              {i > 0 && <Link2 className="size-3.5 text-ink-muted" aria-label={t('finding.with')} />}
              {n}
            </span>
          ))}
        </p>
      )}
      <p className={cn('text-[15px] leading-relaxed text-ink', names.length ? 'mt-1' : 'mt-2.5')}>{f.message}</p>
      {(f.mechanism || f.recommendation) && (
        <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
          {f.mechanism && (
            <div>
              <dt className="font-semibold text-ink-muted">{t('finding.mechanism')}</dt>
              <dd className="mt-0.5 text-ink-soft">{f.mechanism}</dd>
            </div>
          )}
          {f.recommendation && (
            <div>
              <dt className="font-semibold text-ink-muted">{t('finding.recommendation')}</dt>
              <dd className="mt-0.5 text-ink-soft">{f.recommendation}</dd>
            </div>
          )}
        </dl>
      )}
      <p className="mt-3 text-[13px] text-ink-muted">
        {t('finding.source')}: <span className="font-semibold text-ink-soft">{f.source}</span>
      </p>

      {isMajor && onAcknowledgeChange && (
        <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-md bg-burgundy-50 p-3 ring-1 ring-rose">
          <Checkbox checked={!!acknowledged} onCheckedChange={(v) => onAcknowledgeChange(v === true)} className="mt-0.5" />
          <span className="text-[15px] font-semibold text-ink">{t('finding.ackLabel')}</span>
        </label>
      )}
      {isMajor && onAcknowledge && !f.acknowledgedAt && (
        <Button variant="soft" size="sm" className="mt-4" loading={acknowledging} onClick={onAcknowledge}>
          {t('finding.ackStored')}
        </Button>
      )}
      {f.acknowledgedAt && (
        <p className="mt-3 inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink-soft">
          <Check className="size-4 text-ok" aria-hidden />
          {t('finding.acknowledgedOn', { date: formatDate(f.acknowledgedAt, locale, { day: 'numeric', month: 'short', year: 'numeric' }) })}
        </p>
      )}
    </article>
  );
}
