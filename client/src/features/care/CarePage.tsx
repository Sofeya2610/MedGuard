import { useState } from 'react';
import { Link } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronRight, HeartHandshake, MailPlus, UserRoundCheck, Users } from 'lucide-react';
import { toast } from 'sonner';
import { useI18n } from '@/i18n';
import { useAuth } from '@/features/auth/AuthProvider';
import { http, toProblem } from '@/shared/api/http';
import { qk, useCareLinks } from '@/shared/api/queries';
import type { CareLink } from '@/shared/api/types';
import { formatDate } from '@/shared/lib/dates';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { Switch } from '@/shared/ui/controls';
import { Field } from '@/shared/ui/field';
import { Input } from '@/shared/ui/input';
import { PageHeader } from '@/shared/ui/page-header';
import { Spinner } from '@/shared/ui/spinner';
import { EmptyState, ErrorState } from '@/shared/ui/states';
import { initials } from '@/app/shell/UserMenu';

function StatusBadge({ status }: { status: CareLink['status'] }) {
  const { t } = useI18n();
  return <Badge tone={status === 'accepted' ? 'ok' : status === 'pending' ? 'caution' : 'outline'}>{t(`care.status.${status}`)}</Badge>;
}

function InviteForm({ onDone }: { onDone: () => void }) {
  const { t } = useI18n();
  const [email, setEmail] = useState('');
  const [history, setHistory] = useState(true);
  const [alerts, setAlerts] = useState(true);
  const [intake, setIntake] = useState(true);
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError(t('auth.error.email'));
    setBusy(true);
    setError(undefined);
    try {
      await http.post('/care/links', { email: email.trim(), canViewHistory: history, receiveMissedAlerts: alerts, receiveIntakeAlerts: intake });
      toast.success(t('care.invited', { email: email.trim() }));
      setEmail('');
      onDone();
    } catch (err) {
      const p = toProblem(err);
      setError(p.status === 409 ? t('care.inviteExists') : (p.detail ?? t('error.generic')));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="p-5 sm:p-6">
      <h2 className="text-[17px] font-bold text-ink">{t('care.inviteTitle')}</h2>
      <p className="mt-1 text-[15px] text-ink-muted">{t('care.inviteHint')}</p>
      <form onSubmit={submit} className="mt-5 space-y-4" noValidate>
        <Field label={t('auth.email')} error={error}>
          <Input type="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <label className="flex items-center justify-between gap-4">
          <span className="text-[15px] text-ink">{t('care.canViewHistory')}</span>
          <Switch checked={history} onCheckedChange={setHistory} />
        </label>
        <label className="flex items-center justify-between gap-4">
          <span className="text-[15px] text-ink">{t('care.receiveMissedAlerts')}</span>
          <Switch checked={alerts} onCheckedChange={setAlerts} />
        </label>
        <label className="flex items-center justify-between gap-4">
          <span className="text-[15px] text-ink">{t('care.receiveIntakeAlerts')}</span>
          <Switch checked={intake} onCheckedChange={setIntake} />
        </label>
        <Button type="submit" loading={busy} className="w-full">
          <MailPlus aria-hidden /> {t('care.invite')}
        </Button>
      </form>
    </Card>
  );
}

function PatientCare() {
  const { t, locale } = useI18n();
  const links = useCareLinks();
  const qc = useQueryClient();
  const refresh = () => void qc.invalidateQueries({ queryKey: qk.care });
  const patch = async (id: string, body: object) => {
    try {
      await http.patch(`/care/links/${id}`, body);
      refresh();
    } catch (e) {
      toast.error(toProblem(e).detail ?? t('error.generic'));
    }
  };
  const visible = (links.data ?? []).filter((l) => l.status !== 'revoked');
  return (
    <>
      <PageHeader title={t('care.title')} description={t('care.subtitle')} />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-8">
        <Card className="overflow-hidden">
          {links.isLoading ? (
            <Spinner />
          ) : links.isError ? (
            <ErrorState error={links.error} onRetry={() => links.refetch()} />
          ) : !visible.length ? (
            <EmptyState icon={HeartHandshake} title={t('care.empty.title')} description={t('care.empty.body')} />
          ) : (
            <ul className="divide-y divide-line">
              {visible.map((l) => (
                <li key={l.id} className="p-5 sm:p-6">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="grid size-10 place-items-center rounded-full bg-burgundy-100 text-burgundy">
                      <Users className="size-[18px]" aria-hidden />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[15px] font-bold text-ink">{l.inviteEmail}</p>
                      <p className="text-sm text-ink-muted">{t('care.since', { date: formatDate(l.createdAt, locale) })}</p>
                    </div>
                    <StatusBadge status={l.status} />
                  </div>
                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    <label className="flex items-center justify-between gap-3 rounded-md bg-ivory/60 px-3.5 py-2.5 ring-1 ring-line">
                      <span className="text-sm text-ink">{t('care.canViewHistory')}</span>
                      <Switch checked={l.canViewHistory} onCheckedChange={(v) => patch(l.id, { canViewHistory: v })} />
                    </label>
                    <label className="flex items-center justify-between gap-3 rounded-md bg-ivory/60 px-3.5 py-2.5 ring-1 ring-line">
                      <span className="text-sm text-ink">{t('care.receiveMissedAlerts')}</span>
                      <Switch checked={l.receiveMissedAlerts} onCheckedChange={(v) => patch(l.id, { receiveMissedAlerts: v })} />
                    </label>
                    <label className="flex items-center justify-between gap-3 rounded-md bg-ivory/60 px-3.5 py-2.5 ring-1 ring-line">
                      <span className="text-sm text-ink">{t('care.receiveIntakeAlerts')}</span>
                      <Switch checked={l.receiveIntakeAlerts} onCheckedChange={(v) => patch(l.id, { receiveIntakeAlerts: v })} />
                    </label>
                  </div>
                  <ConfirmDialog
                    trigger={
                      <Button variant="ghost" size="sm" className="mt-3 -ml-2 text-burgundy">
                        {t('care.revoke')}
                      </Button>
                    }
                    title={t('care.revokeTitle')}
                    description={t('care.revokeBody', { email: l.inviteEmail })}
                    confirmLabel={t('care.revoke')}
                    tone="danger"
                    onConfirm={() => patch(l.id, { status: 'revoked' })}
                  />
                </li>
              ))}
            </ul>
          )}
        </Card>
        <InviteForm onDone={refresh} />
      </div>
    </>
  );
}

function CaregiverCare() {
  const { t, locale } = useI18n();
  const links = useCareLinks();
  const qc = useQueryClient();
  const patch = async (id: string, status: 'accepted' | 'revoked') => {
    try {
      await http.patch(`/care/links/${id}`, { status });
      await qc.invalidateQueries({ queryKey: ['care'] });
      toast.success(status === 'accepted' ? t('care.accepted') : t('care.declined'));
    } catch (e) {
      toast.error(toProblem(e).detail ?? t('error.generic'));
    }
  };
  const pending = (links.data ?? []).filter((l) => l.status === 'pending');
  const accepted = (links.data ?? []).filter((l) => l.status === 'accepted');
  return (
    <>
      <PageHeader title={t('care.patientsTitle')} description={t('care.patientsSubtitle')} />
      {links.isLoading ? (
        <Spinner />
      ) : links.isError ? (
        <Card>
          <ErrorState error={links.error} onRetry={() => links.refetch()} />
        </Card>
      ) : (
        <div className="space-y-8">
          {pending.length > 0 && (
            <section aria-labelledby="pending-h">
              <h2 id="pending-h" className="mb-3 text-lg font-bold text-ink">
                {t('care.pendingInvites')}
              </h2>
              <ul className="grid gap-3 md:grid-cols-2">
                {pending.map((l) => (
                  <li key={l.id}>
                    <Card className="flex flex-col gap-4 p-5 ring-rose sm:flex-row sm:items-center">
                      <div className="min-w-0 flex-1">
                        <p className="text-[15px] font-bold text-ink">{l.patientName ?? '—'}</p>
                        <p className="text-sm text-ink-muted">{t('care.invitedYou', { date: formatDate(l.createdAt, locale) })}</p>
                      </div>
                      <div className="flex gap-2">
                        <Button size="sm" variant="ghost" onClick={() => patch(l.id, 'revoked')}>
                          {t('care.decline')}
                        </Button>
                        <Button size="sm" onClick={() => patch(l.id, 'accepted')}>
                          <UserRoundCheck aria-hidden /> {t('care.accept')}
                        </Button>
                      </div>
                    </Card>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section aria-labelledby="patients-h">
            <h2 id="patients-h" className="mb-3 text-lg font-bold text-ink">
              {t('care.yourPatients')}
            </h2>
            {!accepted.length ? (
              <Card>
                <EmptyState icon={Users} title={t('care.noPatients')} description={t('care.noPatientsHint')} />
              </Card>
            ) : (
              <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {accepted.map((l) => (
                  <li key={l.id}>
                    <Link to={`/care/patients/${l.patientId}`} className="block rounded-lg bg-surface p-5 shadow-soft ring-1 ring-ink/[0.06] transition-shadow hover:shadow-lift">
                      <div className="flex items-center gap-3.5">
                        <span className="grid size-11 place-items-center rounded-full bg-burgundy text-sm font-bold text-surface">{initials(l.patientName ?? '?')}</span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[16px] font-bold text-ink">{l.patientName}</p>
                          <p className="text-sm text-ink-muted">{l.canViewHistory ? t('care.historyShared') : t('care.historyHidden')}</p>
                        </div>
                        <ChevronRight className="size-5 text-ink-muted" aria-hidden />
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </>
  );
}

export function CarePage() {
  const { user } = useAuth();
  return user?.role === 'caregiver' ? <CaregiverCare /> : <PatientCare />;
}
