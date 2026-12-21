import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { ArrowLeft, BookOpenText, CircleCheckBig, CirclePause, CirclePlay, CircleSlash, FlaskConical, Pencil } from 'lucide-react';
import { toast } from 'sonner';
import type { Finding, RxStatus } from '@medguard/shared';
import { useI18n } from '@/i18n';
import { http, toProblem } from '@/shared/api/http';
import { useDrug, useDrugLabel, useIntake, useInvalidateCourse, usePrescription, usePrescriptions, useSaveSchedules } from '@/shared/api/queries';
import { formatDate } from '@/shared/lib/dates';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { Dialog, DialogContent } from '@/shared/ui/dialog';
import { Field } from '@/shared/ui/field';
import { Input, Textarea } from '@/shared/ui/input';
import { Switch } from '@/shared/ui/controls';
import { Skeleton } from '@/shared/ui/skeleton';
import { Spinner } from '@/shared/ui/spinner';
import { EmptyState, ErrorState } from '@/shared/ui/states';
import { CompatibilityPanel, majorFingerprints } from '@/features/check/CompatibilityPanel';
import { DoseCard } from '@/features/today/DoseCard';
import { useAuth } from '@/features/auth/AuthProvider';
import { History } from 'lucide-react';
import type { Prescription } from '@/shared/api/types';
import { RxStatusBadge } from './RxStatusBadge';
import { ScheduleEditor, scheduleErrors, describeDays, type ScheduleDraft } from './ScheduleEditor';

function EditDoseDialog({ rx, onDone }: { rx: Prescription; onDone: () => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(String(rx.doseAmount));
  const [unit, setUnit] = useState(rx.doseUnit);
  const [withFood, setWithFood] = useState(rx.withFood);
  const [instructions, setInstructions] = useState(rx.instructions ?? '');
  const [endDate, setEndDate] = useState(rx.endDate ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    const a = Number(amount.replace(',', '.'));
    if (!(a > 0)) return setError(t('rxForm.error.dose'));
    if (endDate && endDate < rx.startDate) return setError(t('rxForm.error.endBeforeStart'));
    setBusy(true);
    setError(null);
    try {
      await http.patch(`/prescriptions/${rx.id}`, { doseAmount: a, doseUnit: unit.trim(), withFood, instructions: instructions.trim() || null, endDate: endDate || null });
      toast.success(t('common.saved'));
      setOpen(false);
      onDone();
    } catch (e) {
      const p = toProblem(e);
      setError(p.detail ?? t('error.generic'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
        <Pencil aria-hidden /> {t('common.edit')}
      </Button>
      <DialogContent title={t('rxDetail.editTitle')} description={t('rxDetail.editHint')}>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('rxForm.amount')}>
              <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </Field>
            <Field label={t('rxForm.unit')}>
              <Input value={unit} maxLength={20} onChange={(e) => setUnit(e.target.value)} />
            </Field>
          </div>
          <Field label={t('rxForm.end')} hint={t('rxForm.endHint')}>
            <Input type="date" value={endDate} min={rx.startDate} onChange={(e) => setEndDate(e.target.value)} />
          </Field>
          <label className="flex cursor-pointer items-center justify-between gap-4 rounded-md bg-ivory/60 px-4 py-3 ring-1 ring-line">
            <span className="text-[15px] font-semibold text-ink">{t('dose.withFood')}</span>
            <Switch checked={withFood} onCheckedChange={setWithFood} />
          </label>
          <Field label={t('rxForm.instructions')}>
            <Textarea value={instructions} maxLength={1000} onChange={(e) => setInstructions(e.target.value)} />
          </Field>
          {error && <p role="alert" className="text-sm font-medium text-burgundy">{error}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button loading={busy} onClick={save}>
              {t('common.save')}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function PrescriptionDetailPage() {
  const { id = '' } = useParams();
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const tz = user?.timezone ?? 'Europe/Kyiv';
  const rx = usePrescription(id);
  const all = usePrescriptions('active');
  const drug = useDrug(rx.data?.drugId);
  const [showLabel, setShowLabel] = useState(false);
  const label = useDrugLabel(rx.data?.drugId ?? 0, showLabel && !!rx.data);
  const intake = useIntake({ drugId: rx.data?.drugId, page: 1, limit: 6 });
  const invalidate = useInvalidateCourse();
  const saveSchedules = useSaveSchedules(id);
  const [draft, setDraft] = useState<ScheduleDraft[] | null>(null);
  const [resumeFindings, setResumeFindings] = useState<Finding[] | null>(null);
  const [resumeAck, setResumeAck] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (rx.data && draft === null)
      setDraft(rx.data.schedules.filter((s) => s.active).map((s) => ({ timeOfDay: s.timeOfDay, daysOfWeek: s.daysOfWeek, tz: s.tz, graceMinutes: s.graceMinutes })));
  }, [rx.data, draft]);

  const names = useMemo(() => {
    const m = new Map<number, string>();
    all.data?.items.forEach((p) => m.set(p.drugId, p.drugName));
    if (rx.data) m.set(rx.data.drugId, rx.data.drugName);
    return m;
  }, [all.data, rx.data]);

  if (rx.isLoading) return <Spinner />;
  if (rx.isError || !rx.data) return <ErrorState error={rx.error} onRetry={() => rx.refetch()} />;
  const p = rx.data;
  const finished = p.status === 'completed' || p.status === 'cancelled';

  const setStatus = async (status: RxStatus, ack: string[] = []) => {
    try {
      await http.patch(`/prescriptions/${p.id}`, { status, acknowledgedFindingIds: ack });
      await invalidate();
      setResumeFindings(null);
      toast.success(t(`rxDetail.toast.${status}`));
    } catch (e) {
      const pr = toProblem(e);
      if (pr.code === 'acknowledge_required' && Array.isArray(pr.findings)) {
        setResumeAck(new Set());
        setResumeFindings(pr.findings as Finding[]);
      } else toast.error(pr.detail ?? t('error.generic'));
    }
  };

  const schedulesDirty =
    draft !== null &&
    JSON.stringify(draft) !==
      JSON.stringify(p.schedules.filter((s) => s.active).map((s) => ({ timeOfDay: s.timeOfDay, daysOfWeek: s.daysOfWeek, tz: s.tz, graceMinutes: s.graceMinutes })));

  const saveSched = async () => {
    if (!draft || Object.keys(scheduleErrors(draft)).length) return;
    try {
      await saveSchedules.mutateAsync(draft);
      toast.success(t('schedule.saved'));
      setDraft(null);
    } catch (e) {
      toast.error(toProblem(e).detail ?? t('error.generic'));
    }
  };

  return (
    <>
      <Link to="/course" className="mb-4 inline-flex h-11 items-center gap-1.5 text-[15px] font-semibold text-ink-muted hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden /> {t('course.title')}
      </Link>

      <header className="mb-8 flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <div className="mb-2">
            <RxStatusBadge status={p.status} />
          </div>
          <h1 className="text-[28px] font-bold leading-tight text-ink sm:text-[34px]">{p.drugName}</h1>
          <p className="mt-1 text-base text-ink-muted">{[p.inn, p.strength, p.form].filter(Boolean).join(', ')}</p>
        </div>
        {!finished && (
          <div className="flex flex-wrap gap-2">
            {p.status === 'active' ? (
              <ConfirmDialog
                trigger={
                  <Button variant="secondary">
                    <CirclePause aria-hidden /> {t('rxDetail.pause')}
                  </Button>
                }
                title={t('rxDetail.pauseTitle')}
                description={t('rxDetail.pauseBody')}
                confirmLabel={t('rxDetail.pause')}
                onConfirm={() => setStatus('paused')}
              />
            ) : (
              <Button variant="secondary" onClick={() => setStatus('active')}>
                <CirclePlay aria-hidden /> {t('rxDetail.resume')}
              </Button>
            )}
            <ConfirmDialog
              trigger={
                <Button variant="secondary">
                  <CircleCheckBig aria-hidden /> {t('rxDetail.complete')}
                </Button>
              }
              title={t('rxDetail.completeTitle')}
              description={t('rxDetail.completeBody')}
              confirmLabel={t('rxDetail.complete')}
              onConfirm={() => setStatus('completed')}
            />
            <ConfirmDialog
              trigger={
                <Button variant="danger">
                  <CircleSlash aria-hidden /> {t('rxDetail.cancel')}
                </Button>
              }
              title={t('rxDetail.cancelTitle')}
              description={t('rxDetail.cancelBody')}
              confirmLabel={t('rxDetail.cancel')}
              tone="danger"
              onConfirm={() => setStatus('cancelled')}
            />
          </div>
        )}
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] lg:gap-8">
        <div className="space-y-6">
          <Card className="p-5 sm:p-6">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-[17px] font-bold text-ink">{t('rxDetail.details')}</h2>
              {!finished && <EditDoseDialog rx={p} onDone={() => void invalidate()} />}
            </div>
            <dl className="mt-4 divide-y divide-line text-[15px]">
              {[
                [t('course.col.dose'), `${p.doseAmount} ${p.doseUnit}${p.withFood ? `, ${t('dose.withFood').toLowerCase()}` : ''}`],
                [t('course.col.period'), `${formatDate(p.startDate, locale)} – ${p.endDate ? formatDate(p.endDate, locale) : t('course.ongoing')}`],
                [t('rxForm.instructions'), p.instructions || '—'],
              ].map(([k, v]) => (
                <div key={k} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-4 py-3">
                  <dt className="text-ink-muted">{k}</dt>
                  <dd className="font-semibold text-ink">{v}</dd>
                </div>
              ))}
              <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-4 py-3">
                <dt className="text-ink-muted">{t('rxDetail.substances')}</dt>
                <dd className="font-semibold text-ink">
                  {drug.isLoading ? (
                    <Skeleton className="h-5 w-32" />
                  ) : drug.data?.substances.length ? (
                    <span className="inline-flex items-center gap-1.5">
                      <FlaskConical className="size-4 text-burgundy" aria-hidden />
                      {drug.data.substances.map((s) => s.nameUk ?? s.name).join(', ')}
                    </span>
                  ) : (
                    t('rxForm.noSubstances')
                  )}
                </dd>
              </div>
            </dl>
            <p className="mt-4 text-sm text-ink-muted">{t('rxDetail.noAdvice')}</p>
          </Card>

          <Card className="p-5 sm:p-6">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-[17px] font-bold text-ink">{t('rxDetail.label')}</h2>
              <Button variant="ghost" size="sm" onClick={() => setShowLabel((s) => !s)} aria-expanded={showLabel}>
                <BookOpenText aria-hidden /> {showLabel ? t('common.hide') : t('common.show')}
              </Button>
            </div>
            {showLabel && (
              <div className="mt-3">
                {label.isLoading ? (
                  <Skeleton className="h-24" />
                ) : label.data?.text ? (
                  <>
                    <p className="text-sm text-ink-muted">{label.data.note}</p>
                    <div lang="en" className="mt-3 max-h-72 overflow-y-auto whitespace-pre-line rounded-md bg-ivory p-4 text-[15px] leading-relaxed text-ink-soft ring-1 ring-line">
                      {label.data.text}
                    </div>
                    <p className="mt-2 text-[13px] text-ink-muted">{t('finding.source')}: {label.data.source}</p>
                  </>
                ) : (
                  <p className="text-[15px] text-ink-muted">{label.data?.degraded ? t('rxDetail.labelDegraded') : t('rxDetail.labelNone')}</p>
                )}
              </div>
            )}
          </Card>
        </div>

        <div className="space-y-6">
          <Card className="p-5 sm:p-6">
            <h2 className="text-[17px] font-bold text-ink">{t('rxForm.step.schedule')}</h2>
            {finished ? (
              <p className="mt-3 text-[15px] text-ink-muted">
                {p.schedules.length
                  ? p.schedules.map((s) => `${s.timeOfDay} (${describeDays(s.daysOfWeek, t)})`).join('; ')
                  : t('course.noSchedule')}
              </p>
            ) : draft ? (
              <div className="mt-4">
                <ScheduleEditor value={draft} onChange={setDraft} tz={tz} showErrors />
                {schedulesDirty && (
                  <div className="mt-5 flex justify-end gap-2 border-t border-line pt-4">
                    <Button variant="ghost" onClick={() => setDraft(null)}>
                      {t('common.reset')}
                    </Button>
                    <Button loading={saveSchedules.isPending} onClick={saveSched} disabled={Object.keys(scheduleErrors(draft)).length > 0}>
                      {t('schedule.save')}
                    </Button>
                  </div>
                )}
              </div>
            ) : null}
          </Card>

          <Card className="p-5 sm:p-6">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-[17px] font-bold text-ink">{t('rxDetail.recent')}</h2>
              <Link to={`/history?drug=${p.drugId}`} className="inline-flex h-11 items-center text-sm font-semibold text-burgundy hover:underline">
                {t('rxDetail.allHistory')}
              </Link>
            </div>
            <div className="mt-3">
              {intake.isLoading ? (
                <Skeleton className="h-24" />
              ) : intake.isError ? (
                <ErrorState error={intake.error} onRetry={() => intake.refetch()} />
              ) : !intake.data?.items.length ? (
                <EmptyState icon={History} title={t('rxDetail.noIntake')} className="py-6" />
              ) : (
                <ul className="space-y-2.5">
                  {intake.data.items.map((e) => (
                    <li key={e.id}>
                      <DoseCard event={e} tz={tz} readOnly showDate />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Card>
        </div>
      </div>

      <Dialog open={!!resumeFindings} onOpenChange={(o) => !o && setResumeFindings(null)}>
        <DialogContent title={t('rxDetail.resumeAckTitle')} description={t('rxDetail.resumeAckBody')} className="max-w-2xl">
          {resumeFindings && (
            <>
              <CompatibilityPanel
                compact
                result={{
                  maxSeverity: 'major',
                  findings: resumeFindings,
                  dataVersion: '',
                  disclaimer: t('compat.disclaimerShort'),
                  unverifiedDrugs: [],
                }}
                drugName={(i) => (i ? names.get(i) : undefined)}
                acknowledged={resumeAck}
                onToggleAck={(fp, v) =>
                  setResumeAck((s) => {
                    const n = new Set(s);
                    if (v) n.add(fp);
                    else n.delete(fp);
                    return n;
                  })
                }
              />
              <div className="mt-6 flex justify-end gap-2">
                <Button variant="ghost" onClick={() => setResumeFindings(null)}>
                  {t('common.cancel')}
                </Button>
                <Button
                  disabled={!majorFingerprints({ maxSeverity: 'major', findings: resumeFindings, dataVersion: '', disclaimer: '', unverifiedDrugs: [] }).every((f) => resumeAck.has(f))}
                  onClick={() => setStatus('active', [...resumeAck])}
                >
                  {t('rxForm.saveAck')}
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
