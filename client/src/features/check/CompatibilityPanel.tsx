import { CloudOff, FileWarning, ShieldAlert } from 'lucide-react';
import type { CheckResult } from '@medguard/shared';
import { compareSeverityDesc } from '@medguard/shared';
import { cn } from '@/shared/lib/cn';
import { useI18n, type MessageKey } from '@/i18n';
import { formatDate } from '@/shared/lib/dates';
import { SeverityBadge } from './SeverityBadge';
import { FindingCard } from './FindingCard';
import { parseDataVersion } from './dataVersion';

type Props = {
  result: CheckResult;
  drugName: (id?: number) => string | undefined;
  /** preview: fingerprints the user ticked */
  acknowledged?: Set<string>;
  onToggleAck?: (fingerprint: string, v: boolean) => void;
  /** stored check: acknowledge a stored finding by id */
  onAcknowledgeStored?: (findingId: string) => void;
  acknowledgingId?: string | null;
  compact?: boolean;
  className?: string;
};

const HEADLINE: Record<CheckResult['maxSeverity'], MessageKey> = {
  major: 'compat.headline.major',
  moderate: 'compat.headline.moderate',
  minor: 'compat.headline.minor',
  unknown: 'compat.headline.unknown',
  none: 'compat.headline.none',
};

/** The single place where a compatibility result is rendered. Always carries disclaimer + source + data date (BR-01). */
export function CompatibilityPanel({ result, drugName, acknowledged, onToggleAck, onAcknowledgeStored, acknowledgingId, compact, className }: Props) {
  const { t, locale } = useI18n();
  const findings = [...result.findings].sort((a, b) => compareSeverityDesc(a.severity, b.severity));
  const dv = parseDataVersion(result.dataVersion);
  const sources = [...new Set(findings.flatMap((f) => f.source.split('+')))];
  const unverified = result.unverifiedDrugs.map((id) => drugName(id) ?? `#${id}`);

  return (
    <section aria-label={t('compat.title')} className={cn(compact ? 'space-y-3.5' : 'space-y-4', className)}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <SeverityBadge level={result.maxSeverity} />
        <p className="text-[15px] font-semibold text-ink">{t(HEADLINE[result.maxSeverity])}</p>
        {findings.length > 0 && <span className="text-sm text-ink-muted">{t('compat.count', { n: findings.length })}</span>}
      </div>

      {result.degraded && (
        <div role="note" className="flex gap-3 rounded-md bg-caution-soft p-3.5 text-[15px] text-ink">
          <CloudOff className="mt-0.5 size-5 shrink-0 text-caution" aria-hidden />
          <p>{t('compat.degraded')}</p>
        </div>
      )}

      {unverified.length > 0 && (
        <div role="note" className="flex gap-3 rounded-md p-3.5 text-[15px] text-ink ring-1 ring-line-strong [background:repeating-linear-gradient(135deg,transparent_0_6px,rgb(48_39_43/0.03)_6px_12px)]">
          <FileWarning className="mt-0.5 size-5 shrink-0 text-ink-soft" aria-hidden />
          <p>
            <span className="font-semibold">{t('compat.unverified')}</span> {unverified.join(', ')}. {t('compat.unverifiedHint')}
          </p>
        </div>
      )}

      {findings.length === 0 ? (
        <div className="rounded-md bg-ivory p-4 text-[15px] text-ink-soft ring-1 ring-line">
          <p className="font-semibold text-ink">{t('compat.noneFound')}</p>
          <p className="mt-1">{t('compat.notExhaustive')}</p>
        </div>
      ) : (
        <ul className="grid gap-3">
          {findings.map((f, i) => {
            const fp = f.fingerprint ?? f.id ?? String(i);
            return (
              <li key={fp}>
                <FindingCard
                  finding={f}
                  drugName={drugName}
                  acknowledged={acknowledged?.has(fp)}
                  onAcknowledgeChange={onToggleAck && f.fingerprint ? (v) => onToggleAck(f.fingerprint!, v) : undefined}
                  onAcknowledge={onAcknowledgeStored && f.id ? () => onAcknowledgeStored(f.id!) : undefined}
                  acknowledging={acknowledgingId === f.id}
                />
              </li>
            );
          })}
        </ul>
      )}

      <footer className="flex gap-3 border-t border-line pt-4 text-sm text-ink-muted">
        <ShieldAlert className="mt-0.5 size-4 shrink-0 text-burgundy" aria-hidden />
        <div className="space-y-1.5">
          <p className="text-ink-soft">{locale === 'uk' ? result.disclaimer || t('compat.disclaimerShort') : t('compat.disclaimerShort')}</p>
          {result.dataVersion && <p>
            {t('compat.dataset')}: <span className="font-semibold text-ink-soft">{dv.source}</span>
            {dv.date && (
              <>
                {', '}
                {t('compat.dataDate')} <span className="font-semibold text-ink-soft">{formatDate(dv.date, locale)}</span>
              </>
            )}
            {dv.revision && <span> (rev. {dv.revision})</span>}
            {sources.length > 0 && (
              <>
                {'. '}
                {t('compat.sources')}: <span className="font-semibold text-ink-soft">{sources.join(', ')}</span>
              </>
            )}
          </p>}
        </div>
      </footer>
    </section>
  );
}

/** BR-02: every major finding must be acknowledged before saving. */
export function majorFingerprints(result?: CheckResult): string[] {
  return (result?.findings ?? []).filter((f) => f.severity === 'major' && f.fingerprint).map((f) => f.fingerprint!);
}
