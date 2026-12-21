import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ChevronRight, FileDown, Pill, Plus, Soup } from 'lucide-react';
import type { RxStatus } from '@medguard/shared';
import { useI18n } from '@/i18n';
import { usePrescriptions } from '@/shared/api/queries';
import { formatDate } from '@/shared/lib/dates';
import { downloadFile } from '@/shared/lib/download';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { PageHeader } from '@/shared/ui/page-header';
import { Segmented } from '@/shared/ui/segmented';
import { Skeleton } from '@/shared/ui/skeleton';
import { EmptyState, ErrorState } from '@/shared/ui/states';
import { toast } from 'sonner';
import { RxStatusBadge } from './RxStatusBadge';
import { DrugSearch } from '@/features/drugs/DrugSearch';
import { describeDays } from './ScheduleEditor';

type Filter = RxStatus | 'all';

export function CoursePage() {
  const { t, locale } = useI18n();
  const [filter, setFilter] = useState<Filter>('active');
  const q = usePrescriptions(filter === 'all' ? undefined : filter);
  const [pdfBusy, setPdfBusy] = useState(false);
  const nav = useNavigate();
  const exportPdf = async () => {
    setPdfBusy(true);
    try {
      await downloadFile('/reports/course.pdf', 'medguard-course.pdf');
    } catch {
      toast.error(t('reports.failed'));
    } finally {
      setPdfBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        title={t('course.title')}
        description={t('course.subtitle')}
        actions={
          <>
            <Button variant="secondary" onClick={exportPdf} loading={pdfBusy}>
              <FileDown aria-hidden /> {t('reports.coursePdf')}
            </Button>
            <Button asChild>
              <Link to="/course/new">
                <Plus aria-hidden /> {t('course.add')}
              </Link>
            </Button>
          </>
        }
      />
      <DrugSearch
        className="mb-6 max-w-2xl"
        label={t('course.quickAdd')}
        placeholder={t('course.quickAddPlaceholder')}
        onSelect={(d) => nav(`/course/new?drug=${d.id}`)}
      />
      <div className="-mx-4 mb-5 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <Segmented
          label={t('course.filter')}
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'active', label: t('rx.active') },
            { value: 'paused', label: t('rx.paused') },
            { value: 'completed', label: t('rx.completed') },
            { value: 'cancelled', label: t('rx.cancelled') },
            { value: 'all', label: t('common.all') },
          ]}
        />
      </div>

      <Card className="overflow-hidden">
        {q.isLoading ? (
          <div className="space-y-px p-2">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-[76px]" />
            ))}
          </div>
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : !q.data?.items.length ? (
          <EmptyState
            icon={Pill}
            title={filter === 'active' ? t('course.empty.title') : t('course.emptyFilter')}
            description={filter === 'active' ? t('course.empty.body') : undefined}
            action={
              filter === 'active' ? (
                <Button asChild>
                  <Link to="/course/new">
                    <Plus aria-hidden /> {t('course.add')}
                  </Link>
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            {/* column headings for wide screens */}
            <div className="hidden grid-cols-[minmax(0,2.2fr)_minmax(0,1fr)_minmax(0,1.6fr)_minmax(0,1.2fr)_110px_24px] gap-4 border-b border-line bg-ivory/60 px-6 py-3 text-[13px] font-semibold text-ink-muted lg:grid">
              <span>{t('course.col.drug')}</span>
              <span>{t('course.col.dose')}</span>
              <span>{t('course.col.schedule')}</span>
              <span>{t('course.col.period')}</span>
              <span>{t('course.col.status')}</span>
              <span />
            </div>
            <ul className="divide-y divide-line">
              {q.data.items.map((rx) => (
                <li key={rx.id}>
                  <Link
                    to={`/course/${rx.id}`}
                    className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-5 py-4 transition-colors hover:bg-burgundy-50/60 lg:grid-cols-[minmax(0,2.2fr)_minmax(0,1fr)_minmax(0,1.6fr)_minmax(0,1.2fr)_110px_24px] lg:px-6"
                  >
                    <span className="flex min-w-0 items-center gap-3.5">
                      <span className="grid size-10 shrink-0 place-items-center rounded-md bg-ivory text-burgundy ring-1 ring-line">
                        <Pill className="size-[18px]" aria-hidden />
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-base font-bold text-ink">{rx.drugName}</span>
                        <span className="block truncate text-sm text-ink-muted">{[rx.inn, rx.strength, rx.form].filter(Boolean).join(', ')}</span>
                      </span>
                    </span>
                    <span className="justify-self-end lg:hidden">
                      <RxStatusBadge status={rx.status} />
                    </span>
                    <span className="tabular col-span-2 text-[15px] text-ink lg:col-span-1">
                      <span className="font-semibold">
                        {rx.doseAmount} {rx.doseUnit}
                      </span>
                      {rx.withFood && <Soup className="ml-1.5 inline size-4 text-ink-muted" aria-label={t('dose.withFood')} />}
                    </span>
                    <span className="col-span-2 text-sm text-ink-soft lg:col-span-1">
                      {rx.schedules.filter((s) => s.active).length ? (
                        <>
                          <span className="tabular font-semibold text-ink">{rx.schedules.filter((s) => s.active).map((s) => s.timeOfDay).join(', ')}</span>
                          <span className="block text-ink-muted">{describeDays(rx.schedules[0]!.daysOfWeek, t)}</span>
                        </>
                      ) : (
                        <span className="text-ink-muted">{t('course.noSchedule')}</span>
                      )}
                    </span>
                    <span className="col-span-2 text-sm text-ink-muted lg:col-span-1">
                      {formatDate(rx.startDate, locale, { day: 'numeric', month: 'short' })} – {rx.endDate ? formatDate(rx.endDate, locale, { day: 'numeric', month: 'short', year: 'numeric' }) : t('course.ongoing')}
                    </span>
                    <span className="hidden lg:block">
                      <RxStatusBadge status={rx.status} />
                    </span>
                    <ChevronRight className="hidden size-5 text-ink-muted lg:block" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>
    </>
  );
}
