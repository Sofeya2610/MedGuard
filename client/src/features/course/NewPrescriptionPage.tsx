import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { ArrowLeft, FlaskConical, Pill, RefreshCcw, X } from 'lucide-react';
import { toast } from 'sonner';
import type { CheckResult, Finding } from '@medguard/shared';
import { useI18n } from '@/i18n';
import { useAuth } from '@/features/auth/AuthProvider';
import { http, toProblem } from '@/shared/api/http';
import { useDrug, useInvalidateCourse, usePrescriptions, usePreviewCheck } from '@/shared/api/queries';
import type { DrugHit } from '@/shared/api/types';
import { todayIso } from '@/shared/lib/dates';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Checkbox, Switch } from '@/shared/ui/controls';
import { Field } from '@/shared/ui/field';
import { Input, Textarea } from '@/shared/ui/input';
import { Skeleton } from '@/shared/ui/skeleton';
import { ErrorState } from '@/shared/ui/states';
import { DrugSearch } from '@/features/drugs/DrugSearch';
import { CompatibilityPanel, majorFingerprints } from '@/features/check/CompatibilityPanel';
import { FormAlert } from '@/features/auth/FormAlert';
import { ScheduleEditor, scheduleErrors, type ScheduleDraft } from './ScheduleEditor';

const UNITS = ['табл.', 'капс.', 'мг', 'мл', 'крап.', 'дозу'];

function newKey(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `k-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function NewPrescriptionPage() {
  const { t } = useI18n();
  const { user } = useAuth();
  const nav = useNavigate();
  const invalidate = useInvalidateCourse();
  const tz = user?.timezone ?? 'Europe/Kyiv';

  const [params] = useSearchParams();
  const preselect = Number(params.get('drug')) || undefined;
  const [hit, setHit] = useState<DrugHit | null>(null);
  const pre = useDrug(preselect);
  useEffect(() => {
    if (pre.data && !hit) setHit({ id: pre.data.id, tradeName: pre.data.tradeName, inn: pre.data.inn, form: pre.data.form, strength: pre.data.strength, score: 1 });
    // only once, when the preselected drug arrives
  }, [pre.data]);
  const drug = useDrug(hit?.id);
  const preview = usePreviewCheck(hit?.id);
  const active = usePrescriptions('active');

  const [doseAmount, setDoseAmount] = useState('1');
  const [doseUnit, setDoseUnit] = useState('табл.');
  const [withFood, setWithFood] = useState(false);
  const [instructions, setInstructions] = useState('');
  const [startDate, setStartDate] = useState(() => todayIso(tz));
  const [endDate, setEndDate] = useState('');
  const [schedules, setSchedules] = useState<ScheduleDraft[]>([{ timeOfDay: '08:00', daysOfWeek: [1, 2, 3, 4, 5, 6, 7], tz, graceMinutes: 60 }]);
  const [acked, setAcked] = useState<Set<string>>(new Set());
  const [ackUnverified, setAckUnverified] = useState(false);
  const [serverResult, setServerResult] = useState<CheckResult | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const idemKey = useRef(newKey());

  const result = serverResult ?? preview.data;
  const names = useMemo(() => {
    const m = new Map<number, string>();
    active.data?.items.forEach((p) => m.set(p.drugId, p.drugName));
    if (hit) m.set(hit.id, hit.tradeName);
    return m;
  }, [active.data, hit]);
  const drugName = (id?: number) => (id ? names.get(id) : undefined);

  const majors = majorFingerprints(result);
  const allMajorAcked = majors.every((fp) => acked.has(fp));
  const unverifiedSelected = !!hit && !!result?.unverifiedDrugs.includes(hit.id);
  const amount = Number(doseAmount.replace(',', '.'));
  const errs: Record<string, string> = {};
  if (!(amount > 0)) errs.dose = t('rxForm.error.dose');
  if (!doseUnit.trim()) errs.unit = t('auth.error.required');
  if (!startDate) errs.start = t('auth.error.required');
  if (endDate && endDate < startDate) errs.end = t('rxForm.error.endBeforeStart');
  const schedErr = Object.keys(scheduleErrors(schedules)).length > 0;
  const blockedByCheck = !result || preview.isFetching || !allMajorAcked || (unverifiedSelected && !ackUnverified);

  const pick = (d: DrugHit) => {
    setHit(d);
    setAcked(new Set());
    setAckUnverified(false);
    setServerResult(null);
    setFormError(null);
    idemKey.current = newKey();
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (!hit || Object.keys(errs).length || schedErr || blockedByCheck) return;
    setBusy(true);
    setFormError(null);
    try {
      const body = {
        drugId: hit.id,
        doseAmount: amount,
        doseUnit: doseUnit.trim(),
        withFood,
        instructions: instructions.trim() || undefined,
        startDate,
        endDate: endDate || undefined,
        schedules: schedules.map((s) => ({ ...s, daysOfWeek: [...s.daysOfWeek].sort() })),
        acknowledgedFindingIds: [...acked],
        acknowledgeUnverified: ackUnverified,
      };
      const res = await http.post<{ prescription: { id: string } }>('/prescriptions', body, { headers: { 'Idempotency-Key': idemKey.current } });
      await invalidate();
      toast.success(t('rxForm.saved', { drug: hit.tradeName }));
      nav(`/course/${res.data.prescription.id}`);
    } catch (err) {
      const p = toProblem(err);
      if (p.code === 'acknowledge_required' && Array.isArray(p.findings)) {
        // the course changed since the preview: show the server's findings and ask again
        const findings = p.findings as Finding[];
        setServerResult({ ...(result as CheckResult), findings, maxSeverity: 'major' });
        setFormError(t('rxForm.error.ackRequired'));
        idemKey.current = newKey();
      } else if (p.code === 'acknowledge_unverified_required') {
        setFormError(t('rxForm.error.ackUnverified'));
        idemKey.current = newKey();
      } else if (p.code === 'duplicate_prescription') {
        setFormError(t('rxForm.error.duplicate'));
      } else if (p.code === 'validation_failed') {
        setFormError(p.errors?.map((x) => `${x.path}: ${x.message}`).join('; ') || t('error.generic'));
        idemKey.current = newKey();
      } else setFormError(t('error.generic'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate>
      <Link to="/course" className="mb-4 inline-flex h-11 items-center gap-1.5 text-[15px] font-semibold text-ink-muted hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden /> {t('course.title')}
      </Link>
      <h1 className="text-[26px] font-bold leading-tight text-ink sm:text-[30px]">{t('rxForm.title')}</h1>
      <p className="mt-1.5 max-w-2xl text-[15px] text-ink-muted sm:text-base">{t('rxForm.subtitle')}</p>

      <div className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-8 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-6">
          {/* Step 1: medicine */}
          <Card className="p-5 sm:p-6">
            <h2 className="flex items-center gap-2.5 text-[17px] font-bold text-ink">
              <span className="grid size-7 place-items-center rounded-full bg-burgundy text-[13px] text-surface">1</span>
              {t('rxForm.step.drug')}
            </h2>
            <div className="mt-4">
              {!hit ? (
                <>
                  <DrugSearch onSelect={pick} autoFocus label={t('rxForm.searchLabel')} />
                  <p className="mt-2 text-sm text-ink-muted">{t('rxForm.searchHint')}</p>
                  {submitted && <p role="alert" className="mt-2 text-sm font-medium text-burgundy">{t('rxForm.error.drug')}</p>}
                </>
              ) : (
                <div className="flex items-start gap-4 rounded-md bg-ivory p-4 ring-1 ring-line">
                  <span className="grid size-11 shrink-0 place-items-center rounded-md bg-burgundy text-surface">
                    <Pill className="size-5" aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[17px] font-bold text-ink">{hit.tradeName}</p>
                    <p className="text-sm text-ink-muted">{[hit.inn, hit.form, hit.strength].filter(Boolean).join(', ')}</p>
                    {drug.data && (
                      <p className="mt-2 flex flex-wrap items-center gap-1.5 text-sm text-ink-soft">
                        <FlaskConical className="size-4 text-burgundy" aria-hidden />
                        {drug.data.substances.length
                          ? drug.data.substances.map((s) => s.nameUk ?? s.name).join(', ')
                          : t('rxForm.noSubstances')}
                        {drug.data.atcCode && <span className="text-ink-muted">ATC {drug.data.atcCode}</span>}
                      </p>
                    )}
                  </div>
                  <Button type="button" variant="ghost" size="icon" onClick={() => setHit(null)}>
                    <X aria-hidden />
                    <span className="sr-only">{t('rxForm.changeDrug')}</span>
                  </Button>
                </div>
              )}
            </div>
          </Card>

          {/* Step 2: dose */}
          <Card className="p-5 sm:p-6">
            <h2 className="flex items-center gap-2.5 text-[17px] font-bold text-ink">
              <span className="grid size-7 place-items-center rounded-full bg-burgundy text-[13px] text-surface">2</span>
              {t('rxForm.step.dose')}
            </h2>
            <p className="mt-1 text-sm text-ink-muted">{t('rxForm.doseHint')}</p>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Field label={t('rxForm.amount')} error={submitted ? errs.dose : undefined}>
                <Input inputMode="decimal" value={doseAmount} onChange={(e) => setDoseAmount(e.target.value)} className="tabular" />
              </Field>
              <Field label={t('rxForm.unit')} error={submitted ? errs.unit : undefined}>
                <Input list="dose-units" value={doseUnit} maxLength={20} onChange={(e) => setDoseUnit(e.target.value)} />
              </Field>
              <datalist id="dose-units">
                {UNITS.map((u) => (
                  <option key={u} value={u} />
                ))}
              </datalist>
              <Field label={t('rxForm.start')} error={submitted ? errs.start : undefined}>
                <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
              </Field>
              <Field label={t('rxForm.end')} hint={t('rxForm.endHint')} error={submitted ? errs.end : undefined}>
                <Input type="date" value={endDate} min={startDate} onChange={(e) => setEndDate(e.target.value)} />
              </Field>
            </div>
            <label className="mt-5 flex cursor-pointer items-center justify-between gap-4 rounded-md bg-ivory/60 px-4 py-3 ring-1 ring-line">
              <span className="text-[15px] font-semibold text-ink">{t('dose.withFood')}</span>
              <Switch checked={withFood} onCheckedChange={setWithFood} />
            </label>
            <Field label={t('rxForm.instructions')} hint={t('rxForm.instructionsHint')} className="mt-5">
              <Textarea value={instructions} maxLength={1000} onChange={(e) => setInstructions(e.target.value)} />
            </Field>
          </Card>

          {/* Step 3: schedule */}
          <Card className="p-5 sm:p-6">
            <h2 className="flex items-center gap-2.5 text-[17px] font-bold text-ink">
              <span className="grid size-7 place-items-center rounded-full bg-burgundy text-[13px] text-surface">3</span>
              {t('rxForm.step.schedule')}
            </h2>
            <p className="mb-4 mt-1 text-sm text-ink-muted">{t('rxForm.scheduleHint')}</p>
            <ScheduleEditor value={schedules} onChange={setSchedules} tz={tz} showErrors={submitted} />
          </Card>
        </div>

        {/* Compatibility, sticky on wide screens */}
        <div className="min-w-0">
          <div className="space-y-4 lg:sticky lg:top-24">
            <Card className="p-5 sm:p-6">
              <div className="mb-4 flex items-center justify-between gap-3">
                <h2 className="text-[17px] font-bold text-ink">{t('rxForm.compatTitle')}</h2>
                {hit && (
                  <Button type="button" variant="ghost" size="sm" onClick={() => preview.refetch()} disabled={preview.isFetching}>
                    <RefreshCcw aria-hidden className={preview.isFetching ? 'animate-spin' : ''} />
                    {t('rxForm.recheck')}
                  </Button>
                )}
              </div>
              {!hit ? (
                <p className="rounded-md bg-ivory px-4 py-4 text-[15px] text-ink-muted ring-1 ring-line">{t('rxForm.compatEmpty')}</p>
              ) : preview.isLoading ? (
                <div className="space-y-3" role="status" aria-label={t('rxForm.checking')}>
                  <Skeleton className="h-8 w-48" />
                  <Skeleton className="h-28" />
                </div>
              ) : preview.isError && !serverResult ? (
                <ErrorState error={preview.error} onRetry={() => preview.refetch()} />
              ) : result ? (
                <CompatibilityPanel
                  compact
                  result={result}
                  drugName={drugName}
                  acknowledged={acked}
                  onToggleAck={(fp, v) =>
                    setAcked((s) => {
                      const n = new Set(s);
                      if (v) n.add(fp);
                      else n.delete(fp);
                      return n;
                    })
                  }
                />
              ) : null}
              {unverifiedSelected && (
                <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-md bg-ivory p-3 ring-1 ring-line-strong">
                  <Checkbox checked={ackUnverified} onCheckedChange={(v) => setAckUnverified(v === true)} className="mt-0.5" />
                  <span className="text-[15px] font-semibold text-ink">{t('rxForm.ackUnverified')}</span>
                </label>
              )}
            </Card>

            {formError && <FormAlert>{formError}</FormAlert>}
            <div className="flex flex-col gap-2 sm:flex-row-reverse">
              <Button type="submit" size="lg" loading={busy} disabled={!!hit && blockedByCheck} className="sm:flex-1">
                {majors.length ? t('rxForm.saveAck') : t('rxForm.save')}
              </Button>
              <Button asChild variant="ghost" size="lg">
                <Link to="/course">{t('common.cancel')}</Link>
              </Button>
            </div>
            {hit && majors.length > 0 && !allMajorAcked && <p className="text-sm text-ink-muted">{t('rxForm.ackPending')}</p>}
          </div>
        </div>
      </div>
    </form>
  );
}
