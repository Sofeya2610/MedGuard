import { useState } from 'react';
import { Link } from 'react-router';
import { ArrowUpRight, CalendarPlus, Pill, Plus, ShieldCheck, Sunrise, Sun, Sunset, MoonStar } from 'lucide-react';
import { useI18n, type MessageKey } from '@/i18n';
import { useAuth } from '@/features/auth/AuthProvider';
import { useAdherence, useChecks, usePrescriptions, useToday } from '@/shared/api/queries';
import { formatDate, formatDateTime, hourOf } from '@/shared/lib/dates';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Segmented } from '@/shared/ui/segmented';
import { Skeleton } from '@/shared/ui/skeleton';
import { EmptyState, ErrorState } from '@/shared/ui/states';
import { SeverityBadge } from '@/features/check/SeverityBadge';
import type { IntakeEvent } from '@/shared/api/types';
import { DayRail } from './DayRail';
import { DoseCard } from './DoseCard';
import { AdherenceRing } from './AdherenceRing';
import { useIntakeActions } from './useIntakeActions';
import { isOpen } from './status';

const PARTS: { key: MessageKey; icon: typeof Sun; from: number; to: number }[] = [
  { key: 'today.part.night', icon: MoonStar, from: 0, to: 5 },
  { key: 'today.part.morning', icon: Sunrise, from: 5, to: 12 },
  { key: 'today.part.day', icon: Sun, from: 12, to: 17 },
  { key: 'today.part.evening', icon: Sunset, from: 17, to: 24 },
];

function greetingKey(h: number): MessageKey {
  if (h < 5) return 'today.greeting.night';
  if (h < 12) return 'today.greeting.morning';
  if (h < 17) return 'today.greeting.day';
  return 'today.greeting.evening';
}

function SummaryLine({ items }: { items: IntakeEvent[] }) {
  const { t } = useI18n();
  if (!items.length) return <>{t('today.summary.none')}</>;
  const taken = items.filter((e) => e.status === 'taken').length;
  const overdue = items.filter((e) => isOpen(e.status) && e.overdue).length;
  const left = items.filter((e) => isOpen(e.status)).length;
  return (
    <>
      {t('today.summary.taken', { taken, total: items.length })}
      {left > 0 && <> {t('today.summary.left', { n: left })}</>}
      {overdue > 0 && <strong className="font-semibold text-burgundy"> {t('today.summary.overdue', { n: overdue })}</strong>}
    </>
  );
}

export function TodayPage() {
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const today = useToday();
  const [days, setDays] = useState<7 | 30 | 90>(7);
  const adherence = useAdherence(days);
  const course = usePrescriptions('active');
  const checks = useChecks(1);
  const { run, busyId } = useIntakeActions();

  const tz = today.data?.timezone ?? user?.timezone ?? 'Europe/Kyiv';
  const items = today.data?.items ?? [];
  const nowHour = hourOf(new Date().toISOString(), tz);
  const firstName = user?.fullName.split(/\s+/)[0] ?? '';
  const lastCheck = checks.data?.items[0];

  return (
    <div className="space-y-6 lg:space-y-8">
      {/* Greeting + the day at a glance */}
      <section className="overflow-hidden rounded-xl bg-surface shadow-soft ring-1 ring-ink/[0.06]">
        <div className="flex flex-col gap-5 px-5 pt-6 sm:flex-row sm:items-end sm:justify-between sm:px-8 sm:pt-8">
          <div>
            <p className="text-[15px] font-semibold text-burgundy first-letter:uppercase">
              {formatDate(today.data?.date ?? new Date().toISOString(), locale, { weekday: 'long', day: 'numeric', month: 'long' })}
            </p>
            <h1 className="mt-1 text-[28px] font-bold leading-tight text-ink sm:text-[34px]">
              {t(greetingKey(nowHour), { name: firstName })}
            </h1>
            <p className="mt-1.5 text-[15px] text-ink-muted sm:text-base">{today.isLoading ? '\u00a0' : <SummaryLine items={items} />}</p>
          </div>
          <Button asChild variant="secondary" className="self-start sm:self-auto">
            <Link to="/course/new">
              <Plus aria-hidden /> {t('course.add')}
            </Link>
          </Button>
        </div>
        <div className="px-5 pb-5 pt-4 sm:px-8 sm:pb-7">
          {today.isLoading ? <Skeleton className="h-[110px]" /> : today.isError ? null : <DayRail events={items} tz={tz} />}
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-8">
        {/* Doses, grouped by part of the day */}
        <section aria-labelledby="doses-h" className="min-w-0">
          <h2 id="doses-h" className="mb-4 text-xl font-bold text-ink">
            {t('today.doses')}
          </h2>
          {today.isLoading ? (
            <div className="space-y-3">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-[84px] rounded-lg" />
              ))}
            </div>
          ) : today.isError ? (
            <Card>
              <ErrorState error={today.error} onRetry={() => today.refetch()} />
            </Card>
          ) : items.length === 0 ? (
            <Card>
              <EmptyState
                icon={CalendarPlus}
                title={t('today.empty.title')}
                description={t('today.empty.body')}
                action={
                  <Button asChild>
                    <Link to="/course/new">
                      <Plus aria-hidden /> {t('course.add')}
                    </Link>
                  </Button>
                }
              />
            </Card>
          ) : (
            <div className="space-y-7">
              {PARTS.map((p) => {
                const group = items.filter((e) => {
                  const h = hourOf(e.plannedAt, tz);
                  return h >= p.from && h < p.to;
                });
                if (!group.length) return null;
                return (
                  <div key={p.key}>
                    <h3 className="mb-3 flex items-center gap-2 text-[15px] font-bold text-ink-soft">
                      <p.icon className="size-[18px] text-burgundy" aria-hidden />
                      {t(p.key)}
                      <span className="ml-1 h-px flex-1 bg-line" aria-hidden />
                    </h3>
                    <ul className="space-y-3">
                      {group.map((e) => (
                        <li key={e.id}>
                          <DoseCard
                            event={e}
                            tz={tz}
                            busy={busyId === e.id}
                            onTake={() => run(e, { kind: 'take' })}
                            onSnooze={(m) => run(e, { kind: 'snooze', minutes: m })}
                            onSkip={(note) => run(e, { kind: 'skip', note })}
                          />
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Side column: adherence, compatibility, course */}
        <aside className="space-y-5">
          <Card className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-[17px] font-bold text-ink">{t('adherence.title')}</h2>
              <Segmented
                className="w-full [&>button]:flex-1"
                label={t('adherence.period')}
                value={days}
                onChange={setDays}
                options={[
                  { value: 7, label: t('period.d7') },
                  { value: 30, label: t('period.d30') },
                  { value: 90, label: t('period.d90') },
                ]}
              />
            </div>
            <div className="mt-5 flex items-center gap-5">
              {adherence.isLoading ? <Skeleton className="size-[120px] rounded-full" /> : <AdherenceRing data={adherence.data} size={120} />}
              <dl className="grid flex-1 gap-2.5 text-sm">
                <div className="flex justify-between gap-2">
                  <dt className="text-ink-muted">{t('adherence.taken')}</dt>
                  <dd className="tabular font-bold text-ink">{adherence.data?.T ?? '—'}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-ink-muted">{t('adherence.late')}</dt>
                  <dd className="tabular font-bold text-ink">{adherence.data?.late ?? '—'}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-ink-muted">{t('adherence.skipped')}</dt>
                  <dd className="tabular font-bold text-ink">{adherence.data?.S ?? '—'}</dd>
                </div>
                <div className="flex justify-between gap-2 border-t border-line pt-2.5">
                  <dt className="text-ink-muted">{t('adherence.streak')}</dt>
                  <dd className="tabular font-bold text-burgundy">{adherence.data ? t('adherence.days', { n: adherence.data.streakDays }) : '—'}</dd>
                </div>
              </dl>
            </div>
            {adherence.data?.percent === null && <p className="mt-4 text-sm text-ink-muted">{t('adherence.noData')}</p>}
          </Card>

          <Card className="p-5">
            <div className="flex items-start justify-between gap-3">
              <h2 className="text-[17px] font-bold text-ink">{t('today.compat')}</h2>
              <ShieldCheck className="size-5 text-burgundy" aria-hidden />
            </div>
            {checks.isLoading ? (
              <Skeleton className="mt-4 h-16" />
            ) : lastCheck ? (
              <div className="mt-3 space-y-2">
                <SeverityBadge level={lastCheck.maxSeverity} />
                <p className="text-sm text-ink-muted">
                  {t('today.lastCheck', { date: formatDateTime(lastCheck.createdAt, tz, locale), n: lastCheck.findingsCount })}
                </p>
              </div>
            ) : (
              <p className="mt-3 text-sm text-ink-muted">{t('today.noChecks')}</p>
            )}
            <Link to="/check" className="mt-4 inline-flex h-11 items-center gap-1 text-[15px] font-semibold text-burgundy hover:underline">
              {t('today.openCheck')} <ArrowUpRight className="size-4" aria-hidden />
            </Link>
          </Card>

          <Card className="p-5">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-[17px] font-bold text-ink">{t('today.activeCourse')}</h2>
              <span className="tabular text-sm font-bold text-ink-muted">{course.data?.total ?? ''}</span>
            </div>
            {course.isLoading ? (
              <Skeleton className="mt-4 h-24" />
            ) : !course.data?.items.length ? (
              <p className="mt-3 text-sm text-ink-muted">{t('today.noCourse')}</p>
            ) : (
              <ul className="mt-3 divide-y divide-line">
                {course.data.items.slice(0, 5).map((rx) => (
                  <li key={rx.id}>
                    <Link to={`/course/${rx.id}`} className="-mx-2 flex min-h-12 items-center gap-3 rounded-md px-2 py-2 hover:bg-burgundy-50">
                      <span className="grid size-9 shrink-0 place-items-center rounded-sm bg-ivory text-burgundy">
                        <Pill className="size-4" aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-semibold text-ink">{rx.drugName}</span>
                        <span className="block truncate text-sm text-ink-muted">
                          {rx.doseAmount} {rx.doseUnit}, {rx.schedules.map((s) => s.timeOfDay).join(', ') || t('course.noSchedule')}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </aside>
      </div>
    </div>
  );
}
