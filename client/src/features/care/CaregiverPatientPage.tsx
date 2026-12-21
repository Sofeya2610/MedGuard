import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Eye, FileDown, FileSpreadsheet, History } from 'lucide-react';
import { toast } from 'sonner';
import { useI18n } from '@/i18n';
import { useAuth } from '@/features/auth/AuthProvider';
import { http } from '@/shared/api/http';
import { useCareLinks } from '@/shared/api/queries';
import type { Adherence, IntakeEvent, Paged } from '@/shared/api/types';
import { downloadFile } from '@/shared/lib/download';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Segmented } from '@/shared/ui/segmented';
import { Skeleton } from '@/shared/ui/skeleton';
import { EmptyState, ErrorState } from '@/shared/ui/states';
import { AdherenceRing } from '@/features/today/AdherenceRing';
import { DoseCard } from '@/features/today/DoseCard';

/** Read-only view of an accepted patient (audited server-side, BR-07). */
export function CaregiverPatientPage() {
  const { id = '' } = useParams();
  const { t } = useI18n();
  const { user } = useAuth();
  const tz = user?.timezone ?? 'Europe/Kyiv';
  const [days, setDays] = useState<7 | 30 | 90>(7);
  const [page, setPage] = useState(1);
  const links = useCareLinks();
  const link = links.data?.find((l) => l.patientId === id && l.status === 'accepted');
  const adherence = useQuery({
    queryKey: ['care', 'adherence', id, days],
    queryFn: async () => (await http.get<Adherence>(`/care/patients/${id}/adherence`, { params: { days } })).data,
  });
  const intake = useQuery({
    queryKey: ['care', 'intake', id, page],
    queryFn: async () => (await http.get<Paged<IntakeEvent>>(`/care/patients/${id}/intake`, { params: { page, limit: 15, to: new Date().toISOString() } })).data,
  });
  const exportFile = async (kind: 'pdf' | 'csv') => {
    try {
      if (kind === 'pdf') await downloadFile('/reports/adherence.pdf', 'medguard-adherence.pdf', { patientId: id });
      else await downloadFile('/reports/intake.csv', 'medguard-intake.csv', { patientId: id });
    } catch {
      toast.error(t('reports.failed'));
    }
  };

  return (
    <>
      <Link to="/care" className="mb-4 inline-flex h-11 items-center gap-1.5 text-[15px] font-semibold text-ink-muted hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden /> {t('care.patientsTitle')}
      </Link>
      <header className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="mb-1 inline-flex items-center gap-1.5 text-sm font-semibold text-burgundy">
            <Eye className="size-4" aria-hidden /> {t('care.readOnly')}
          </p>
          <h1 className="text-[28px] font-bold leading-tight text-ink sm:text-[32px]">{link?.patientName ?? '…'}</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => exportFile('csv')}>
            <FileSpreadsheet aria-hidden /> CSV
          </Button>
          <Button variant="secondary" onClick={() => exportFile('pdf')}>
            <FileDown aria-hidden /> {t('reports.adherencePdf')}
          </Button>
        </div>
      </header>

      <div className="grid gap-6 lg:grid-cols-[300px_minmax(0,1fr)] lg:gap-8">
        <Card className="flex flex-col items-center gap-5 p-6">
          <Segmented
            label={t('adherence.period')}
            value={days}
            onChange={setDays}
            options={[
              { value: 7, label: t('period.d7') },
              { value: 30, label: t('period.d30') },
              { value: 90, label: t('period.d90') },
            ]}
          />
          {adherence.isLoading ? (
            <Skeleton className="size-[148px] rounded-full" />
          ) : adherence.isError ? (
            <ErrorState error={adherence.error} onRetry={() => adherence.refetch()} />
          ) : (
            <>
              <AdherenceRing data={adherence.data} size={148} />
              <p className="text-center text-sm text-ink-muted">
                {adherence.data?.percent === null ? t('adherence.noData') : t('history.formula', { T: adherence.data!.T, D: adherence.data!.D, S: adherence.data!.S })}
              </p>
            </>
          )}
        </Card>
        <section aria-labelledby="cg-log" className="min-w-0">
          <h2 id="cg-log" className="mb-4 text-xl font-bold text-ink">
            {t('history.log')}
          </h2>
          {intake.isLoading ? (
            <Skeleton className="h-40 rounded-lg" />
          ) : intake.isError ? (
            <Card>
              <ErrorState error={intake.error} onRetry={() => intake.refetch()} />
            </Card>
          ) : !intake.data?.items.length ? (
            <Card>
              <EmptyState icon={History} title={t('history.empty.title')} />
            </Card>
          ) : (
            <>
              <ul className="space-y-2.5">
                {intake.data.items.map((e) => (
                  <li key={e.id}>
                    <DoseCard event={e} tz={tz} readOnly showDate />
                  </li>
                ))}
              </ul>
              {intake.data.total > intake.data.limit && (
                <div className="mt-5 flex items-center justify-center gap-3">
                  <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                    {t('common.prev')}
                  </Button>
                  <Button variant="secondary" size="sm" disabled={page * intake.data.limit >= intake.data.total} onClick={() => setPage((p) => p + 1)}>
                    {t('common.next')}
                  </Button>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </>
  );
}
