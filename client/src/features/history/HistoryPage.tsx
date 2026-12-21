import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { FileDown, FileSpreadsheet, History, Table2, BarChart3 } from 'lucide-react';
import { toast } from 'sonner';
import { useI18n } from '@/i18n';
import { useAuth } from '@/features/auth/AuthProvider';
import { http } from '@/shared/api/http';
import { useAdherence, useIntake, usePrescriptions } from '@/shared/api/queries';
import type { IntakeEvent, Paged } from '@/shared/api/types';
import { downloadFile } from '@/shared/lib/download';
import { cn } from '@/shared/lib/cn';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { NativeSelect } from '@/shared/ui/input';
import { PageHeader } from '@/shared/ui/page-header';
import { Segmented } from '@/shared/ui/segmented';
import { Skeleton } from '@/shared/ui/skeleton';
import { EmptyState, ErrorState } from '@/shared/ui/states';
import { AdherenceRing } from '@/features/today/AdherenceRing';
import { DoseCard } from '@/features/today/DoseCard';
import { AdherenceChart, type DayBucket } from './AdherenceChart';

type Days = 7 | 30 | 90;

/** Loads every event of the window (pages of 100) for the chart. */
function useAllIntake(from: string, to: string, drugId?: number) {
  return useQuery({
    queryKey: ['intake', 'all', from, to, drugId ?? null],
    queryFn: async () => {
      const out: IntakeEvent[] = [];
      for (let page = 1; page <= 20; page++) {
        const { data } = await http.get<Paged<IntakeEvent>>('/intake', { params: { from, to, drugId, page, limit: 100 } });
        out.push(...data.items);
        if (page * data.limit >= data.total) break;
      }
      return out;
    },
  });
}

function dayKey(iso: string, tz: string) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
}

export function HistoryPage() {
  const { t } = useI18n();
  const { user } = useAuth();
  const tz = user?.timezone ?? 'Europe/Kyiv';
  const [params, setParams] = useSearchParams();
  const days = (Number(params.get('days')) || 30) as Days;
  const drugId = Number(params.get('drug')) || undefined;
  const [page, setPage] = useState(1);
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const set = (k: string, v?: string) => {
    const n = new URLSearchParams(params);
    if (v) n.set(k, v);
    else n.delete(k);
    setParams(n, { replace: true });
    setPage(1);
  };

  const { from, to } = useMemo(() => {
    const end = new Date();
    return { from: new Date(end.getTime() - days * 86_400_000).toISOString(), to: end.toISOString() };
  }, [days]);

  const course = usePrescriptions();
  const drugs = useMemo(() => {
    const m = new Map<number, string>();
    course.data?.items.forEach((p) => m.set(p.drugId, p.drugName));
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [course.data]);
  const adherence = useAdherence(days, drugId);
  const all = useAllIntake(from, to, drugId);
  const list = useIntake({ from, to, drugId, page, limit: 20 });

  const buckets: DayBucket[] = useMemo(() => {
    const map = new Map<string, DayBucket>();
    for (let i = days - 1; i >= 0; i--) {
      const k = dayKey(new Date(Date.now() - i * 86_400_000).toISOString(), tz);
      map.set(k, { day: k, taken: 0, late: 0, skipped: 0, missed: 0, open: 0 });
    }
    for (const e of all.data ?? []) {
      const b = map.get(dayKey(e.plannedAt, tz));
      if (!b) continue;
      if (e.status === 'taken') {
        if (e.takenAt && new Date(e.takenAt) > new Date(e.deadlineAt)) b.late++;
        else b.taken++;
      } else if (e.status === 'skipped') b.skipped++;
      else if (e.status === 'missed') b.missed++;
      else b.open++;
    }
    return [...map.values()];
  }, [all.data, days, tz]);

  const exportFile = async (kind: 'pdf' | 'csv') => {
    try {
      if (kind === 'pdf') await downloadFile('/reports/adherence.pdf', 'medguard-adherence.pdf', { from, to });
      else await downloadFile('/reports/intake.csv', 'medguard-intake.csv', { from, to });
    } catch {
      toast.error(t('reports.failed'));
    }
  };

  return (
    <>
      <PageHeader
        title={t('history.title')}
        description={t('history.subtitle')}
        actions={
          <>
            <Button variant="secondary" onClick={() => exportFile('csv')}>
              <FileSpreadsheet aria-hidden /> CSV
            </Button>
            <Button variant="secondary" onClick={() => exportFile('pdf')}>
              <FileDown aria-hidden /> {t('reports.adherencePdf')}
            </Button>
          </>
        }
      />

      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Segmented
          label={t('adherence.period')}
          value={days}
          onChange={(v) => set('days', String(v))}
          options={[
            { value: 7, label: t('period.d7long') },
            { value: 30, label: t('period.d30long') },
            { value: 90, label: t('period.d90long') },
          ]}
        />
        <div className="sm:w-72">
          <label htmlFor="drug-filter" className="sr-only">
            {t('history.drugFilter')}
          </label>
          <NativeSelect id="drug-filter" value={drugId ?? ''} onChange={(e) => set('drug', e.target.value || undefined)}>
            <option value="">{t('history.allDrugs')}</option>
            {drugs.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </NativeSelect>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[300px_minmax(0,1fr)] lg:gap-8">
        <Card className="flex flex-col items-center p-6 text-center">
          {adherence.isLoading ? (
            <Skeleton className="size-[148px] rounded-full" />
          ) : adherence.isError ? (
            <ErrorState error={adherence.error} onRetry={() => adherence.refetch()} />
          ) : (
            <>
              <AdherenceRing data={adherence.data} size={148} />
              <p className="mt-4 text-[15px] text-ink-soft">
                {adherence.data?.percent === null
                  ? t('adherence.noData')
                  : t('history.formula', { T: adherence.data!.T, D: adherence.data!.D, S: adherence.data!.S })}
              </p>
              <dl className="mt-5 grid w-full grid-cols-3 gap-2 border-t border-line pt-4 text-center">
                {(
                  [
                    ['adherence.late', adherence.data?.late],
                    ['adherence.skipped', adherence.data?.S],
                    ['adherence.streak', adherence.data?.streakDays],
                  ] as const
                ).map(([k, v]) => (
                  <div key={k}>
                    <dd className="tabular text-xl font-bold text-ink">{v ?? '—'}</dd>
                    <dt className="text-[12px] font-semibold text-ink-muted">{t(k)}</dt>
                  </div>
                ))}
              </dl>
            </>
          )}
        </Card>

        <Card className="min-w-0 p-5 sm:p-6">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 className="text-[17px] font-bold text-ink">{t('history.byDay')}</h2>
            <Segmented
              label={t('history.view')}
              value={view}
              onChange={setView}
              options={[
                { value: 'chart', label: t('history.chart') },
                { value: 'table', label: t('history.table') },
              ]}
            />
          </div>
          {all.isLoading ? (
            <Skeleton className="h-56" />
          ) : all.isError ? (
            <ErrorState error={all.error} onRetry={() => all.refetch()} />
          ) : view === 'chart' ? (
            <AdherenceChart buckets={buckets} />
          ) : (
            <div className="max-h-80 overflow-auto rounded-md ring-1 ring-line">
              <table className="w-full text-left text-sm">
                <caption className="sr-only">{t('history.byDay')}</caption>
                <thead className="sticky top-0 bg-ivory text-[13px] text-ink-muted">
                  <tr>
                    {(['history.col.day', 'status.taken', 'history.late', 'status.skipped', 'status.missed'] as const).map((k) => (
                      <th key={k} scope="col" className="px-3 py-2 font-semibold">
                        {t(k)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="tabular divide-y divide-line">
                  {[...buckets].reverse().map((b) => (
                    <tr key={b.day}>
                      <th scope="row" className="px-3 py-2 font-semibold text-ink">
                        {b.day}
                      </th>
                      <td className="px-3 py-2">{b.taken}</td>
                      <td className="px-3 py-2">{b.late}</td>
                      <td className="px-3 py-2">{b.skipped}</td>
                      <td className={cn('px-3 py-2', b.missed > 0 && 'font-bold text-burgundy')}>{b.missed}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-3 flex items-center gap-1.5 text-[13px] text-ink-muted">
            {view === 'chart' ? <Table2 className="size-3.5" aria-hidden /> : <BarChart3 className="size-3.5" aria-hidden />}
            {t('history.altHint')}
          </p>
        </Card>
      </div>

      <section aria-labelledby="log-h" className="mt-8">
        <h2 id="log-h" className="mb-4 text-xl font-bold text-ink">
          {t('history.log')}
        </h2>
        {list.isLoading ? (
          <div className="space-y-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-20 rounded-lg" />
            ))}
          </div>
        ) : list.isError ? (
          <Card>
            <ErrorState error={list.error} onRetry={() => list.refetch()} />
          </Card>
        ) : !list.data?.items.length ? (
          <Card>
            <EmptyState icon={History} title={t('history.empty.title')} description={t('history.empty.body')} />
          </Card>
        ) : (
          <>
            <ul className="space-y-2.5">
              {list.data.items.map((e) => (
                <li key={e.id}>
                  <DoseCard event={e} tz={tz} readOnly showDate />
                </li>
              ))}
            </ul>
            {list.data.total > list.data.limit && (
              <div className="mt-5 flex items-center justify-center gap-3">
                <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                  {t('common.prev')}
                </Button>
                <span className="tabular text-sm text-ink-muted">
                  {page} / {Math.ceil(list.data.total / list.data.limit)}
                </span>
                <Button variant="secondary" size="sm" disabled={page * list.data.limit >= list.data.total} onClick={() => setPage((p) => p + 1)}>
                  {t('common.next')}
                </Button>
              </div>
            )}
          </>
        )}
      </section>
    </>
  );
}
