import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ChevronRight, Plus, ShieldCheck, ShieldQuestion, X } from 'lucide-react';
import { toast } from 'sonner';
import { useI18n } from '@/i18n';
import { useAuth } from '@/features/auth/AuthProvider';
import { http, toProblem } from '@/shared/api/http';
import { useCheck, useChecks, usePreviewCheck } from '@/shared/api/queries';
import type { DrugHit } from '@/shared/api/types';
import { DrugSearch } from '@/features/drugs/DrugSearch';
import type { StoredCheck } from '@/shared/api/types';
import { formatDateTime } from '@/shared/lib/dates';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { PageHeader } from '@/shared/ui/page-header';
import { Skeleton } from '@/shared/ui/skeleton';
import { Spinner } from '@/shared/ui/spinner';
import { EmptyState, ErrorState } from '@/shared/ui/states';
import { CompatibilityPanel } from './CompatibilityPanel';
import { SeverityBadge } from './SeverityBadge';
import { useDrugNames } from './useStoredCheckNames';
import type { MessageKey } from '@/i18n';

function StoredCheckView({ id }: { id: string }) {
  const { t } = useI18n();
  const check = useCheck(id);
  const drugName = useDrugNames();
  const qc = useQueryClient();
  const [ackId, setAckId] = useState<string | null>(null);
  const acknowledge = async (findingId: string) => {
    setAckId(findingId);
    try {
      await http.post(`/findings/${findingId}/acknowledge`);
      await qc.invalidateQueries({ queryKey: ['check', id] });
      toast.success(t('finding.ackDone'));
    } catch (e) {
      toast.error(toProblem(e).detail ?? t('error.generic'));
    } finally {
      setAckId(null);
    }
  };
  if (check.isLoading)
    return (
      <div className="space-y-3">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-36" />
      </div>
    );
  if (check.isError || !check.data) return <ErrorState error={check.error} onRetry={() => check.refetch()} />;
  return <CompatibilityPanel result={check.data} drugName={drugName} onAcknowledgeStored={acknowledge} acknowledgingId={ackId} />;
}

function CheckHistory({ currentId }: { currentId?: string }) {
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const [page, setPage] = useState(1);
  const checks = useChecks(page);
  const tz = user?.timezone ?? 'Europe/Kyiv';
  return (
    <Card className="overflow-hidden">
      <h2 className="px-5 pb-3 pt-5 text-[17px] font-bold text-ink">{t('check.history')}</h2>
      {checks.isLoading ? (
        <Spinner />
      ) : checks.isError ? (
        <ErrorState error={checks.error} onRetry={() => checks.refetch()} />
      ) : !checks.data?.items.length ? (
        <p className="px-5 pb-5 text-[15px] text-ink-muted">{t('check.historyEmpty')}</p>
      ) : (
        <>
          <ul className="divide-y divide-line border-t border-line">
            {checks.data.items.map((c) => (
              <li key={c.id}>
                <Link
                  to={`/check/${c.id}`}
                  aria-current={c.id === currentId ? 'page' : undefined}
                  className="flex min-h-14 items-center gap-3 px-5 py-3 hover:bg-burgundy-50/60 aria-[current=page]:bg-burgundy-50"
                >
                  <SeverityBadge level={c.maxSeverity} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-ink">{formatDateTime(c.createdAt, tz, locale)}</span>
                    <span className="block text-[13px] text-ink-muted">
                      {t(`check.trigger.${c.trigger}` as MessageKey)}, {t('compat.count', { n: c.findingsCount })}
                    </span>
                  </span>
                  <ChevronRight className="size-4 text-ink-muted" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
          {checks.data.total > checks.data.limit && (
            <div className="flex items-center justify-between border-t border-line px-5 py-3">
              <Button variant="ghost" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                {t('common.prev')}
              </Button>
              <span className="tabular text-sm text-ink-muted">
                {page} / {Math.ceil(checks.data.total / checks.data.limit)}
              </span>
              <Button variant="ghost" size="sm" disabled={page * checks.data.limit >= checks.data.total} onClick={() => setPage((p) => p + 1)}>
                {t('common.next')}
              </Button>
            </div>
          )}
        </>
      )}
    </Card>
  );
}

/** Check one medicine against the current course without adding it (POST /prescriptions/preview-check). */
function QuickCheck() {
  const { t } = useI18n();
  const [hit, setHit] = useState<DrugHit | null>(null);
  const preview = usePreviewCheck(hit?.id);
  const names = useDrugNames();
  const drugName = (id?: number) => (hit && id === hit.id ? hit.tradeName : names(id));
  return (
    <Card className="p-5">
      <h2 className="text-[17px] font-bold text-ink">{t('check.quick')}</h2>
      <p className="mt-1 text-sm text-ink-muted">{t('check.quickHint')}</p>
      <div className="mt-4">
        {!hit ? (
          <DrugSearch onSelect={setHit} placeholder={t('drugSearch.placeholder')} />
        ) : (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3 rounded-md bg-ivory px-3.5 py-2.5 ring-1 ring-line">
              <span className="min-w-0 truncate text-[15px] font-bold text-ink">{hit.tradeName}</span>
              <Button variant="ghost" size="icon" onClick={() => setHit(null)}>
                <X aria-hidden />
                <span className="sr-only">{t('rxForm.changeDrug')}</span>
              </Button>
            </div>
            {preview.isLoading ? (
              <Skeleton className="h-28" />
            ) : preview.isError ? (
              <ErrorState error={preview.error} onRetry={() => preview.refetch()} />
            ) : preview.data ? (
              <CompatibilityPanel compact result={preview.data} drugName={drugName} />
            ) : null}
            <Button asChild variant="soft" className="w-full">
              <Link to={`/course/new?drug=${hit.id}`}>
                <Plus aria-hidden /> {t('check.quickAdd')}
              </Link>
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}

export function CheckPage() {
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const qc = useQueryClient();
  const checks = useChecks(1);
  const [running, setRunning] = useState(false);
  const latest = checks.data?.items[0];
  const run = async () => {
    setRunning(true);
    try {
      const { data } = await http.post<StoredCheck>('/checks', { trigger: 'manual' });
      qc.setQueryData(['check', data.checkId], data);
      await qc.invalidateQueries({ queryKey: ['checks'] });
      toast.success(t('check.done'));
    } catch (e) {
      toast.error(toProblem(e).detail ?? t('error.generic'));
    } finally {
      setRunning(false);
    }
  };
  return (
    <>
      <PageHeader
        title={t('check.title')}
        description={t('check.subtitle')}
        actions={
          <Button onClick={run} loading={running}>
            <ShieldCheck aria-hidden /> {t('check.run')}
          </Button>
        }
      />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-8">
        <Card className="p-5 sm:p-7">
          {checks.isLoading ? (
            <Skeleton className="h-40" />
          ) : checks.isError ? (
            <ErrorState error={checks.error} onRetry={() => checks.refetch()} />
          ) : !latest ? (
            <EmptyState
              icon={ShieldQuestion}
              title={t('check.empty.title')}
              description={t('check.empty.body')}
              action={
                <Button onClick={run} loading={running}>
                  {t('check.run')}
                </Button>
              }
            />
          ) : (
            <>
              <p className="mb-5 text-sm font-semibold text-ink-muted">
                {t('check.latest', { date: formatDateTime(latest.createdAt, user?.timezone ?? 'Europe/Kyiv', locale) })}
              </p>
              <StoredCheckView id={latest.id} />
            </>
          )}
        </Card>
        <div className="space-y-6">
          <QuickCheck />
          <CheckHistory currentId={latest?.id} />
        </div>
      </div>
    </>
  );
}

export function CheckDetailPage() {
  const { id = '' } = useParams();
  const { t } = useI18n();
  return (
    <>
      <Link to="/check" className="mb-4 inline-flex h-11 items-center gap-1.5 text-[15px] font-semibold text-ink-muted hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden /> {t('check.title')}
      </Link>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-8">
        <Card className="p-5 sm:p-7">
          <h1 className="mb-5 text-2xl font-bold text-ink">{t('check.detail')}</h1>
          <StoredCheckView id={id} />
        </Card>
        <CheckHistory currentId={id} />
      </div>
    </>
  );
}
