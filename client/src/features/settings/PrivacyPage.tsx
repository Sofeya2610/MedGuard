import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ShieldCheck, ShieldOff, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { useI18n, type MessageKey } from '@/i18n';
import { useAuth } from '@/features/auth/AuthProvider';
import { http, toProblem } from '@/shared/api/http';
import { qk, useMe } from '@/shared/api/queries';
import { formatDate } from '@/shared/lib/dates';
import { Button } from '@/shared/ui/button';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { Input } from '@/shared/ui/input';
import { Spinner } from '@/shared/ui/spinner';
import { ErrorState } from '@/shared/ui/states';
import { SettingsSection } from './SettingsLayout';

const TYPES = ['terms', 'health_data', 'notifications'] as const;

export function PrivacySettingsPage() {
  const { t, locale } = useI18n();
  const { user, logout } = useAuth();
  const me = useMe();
  const qc = useQueryClient();
  const [confirmEmail, setConfirmEmail] = useState('');
  if (me.isLoading) return <Spinner />;
  if (me.isError || !me.data) return <ErrorState error={me.error} onRetry={() => me.refetch()} />;

  const grant = async (type: string) => {
    try {
      await http.post('/me/consents', { type, version: '1' });
      await qc.invalidateQueries({ queryKey: qk.me });
      toast.success(t('privacy.granted'));
    } catch (e) {
      toast.error(toProblem(e).detail ?? t('error.generic'));
    }
  };
  const revoke = async (type: string) => {
    await http.delete(`/me/consents/${type}`);
    await qc.invalidateQueries();
    toast.success(t('privacy.revoked'));
  };
  const deleteAccount = async () => {
    await http.delete('/me');
    toast.success(t('privacy.deleted'));
    await logout();
  };

  return (
    <div className="space-y-6">
      <SettingsSection title={t('privacy.consents')} description={t('privacy.consentsHint')}>
        <ul className="divide-y divide-line">
          {TYPES.filter((type) => user?.role === 'patient' || type !== 'health_data').map((type) => {
            const c = me.data.consents.find((x) => x.type === type);
            return (
              <li key={type} className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-center">
                <span className={c ? 'text-ok' : 'text-ink-muted'}>
                  {c ? <ShieldCheck className="size-5" aria-hidden /> : <ShieldOff className="size-5" aria-hidden />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[15px] font-bold text-ink">{t(`privacy.type.${type}` as MessageKey)}</p>
                  <p className="text-sm text-ink-muted">
                    {c
                      ? t('privacy.grantedOn', { date: formatDate(c.grantedAt, locale), version: c.version })
                      : t('privacy.notGranted')}
                  </p>
                  {type === 'health_data' && c && <p className="mt-1 text-sm text-ink-muted">{t('privacy.revokeWarn')}</p>}
                </div>
                {c ? (
                  <ConfirmDialog
                    trigger={<Button variant="secondary" size="sm">{t('privacy.revoke')}</Button>}
                    title={t('privacy.revokeTitle')}
                    description={type === 'health_data' ? t('privacy.revokeWarn') : t('privacy.revokeBody')}
                    confirmLabel={t('privacy.revoke')}
                    tone="danger"
                    onConfirm={() => revoke(type)}
                  />
                ) : (
                  <Button variant="soft" size="sm" onClick={() => grant(type)}>
                    {t('privacy.grant')}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      </SettingsSection>

      <section className="rounded-lg bg-surface p-5 shadow-soft ring-1 ring-rose sm:p-7">
        <h2 className="flex items-center gap-2 text-[17px] font-bold text-burgundy">
          <TriangleAlert className="size-5" aria-hidden /> {t('privacy.deleteTitle')}
        </h2>
        <p className="mt-2 max-w-2xl text-[15px] text-ink-soft">{t('privacy.deleteBody')}</p>
        <ConfirmDialog
          trigger={
            <Button variant="danger" className="mt-5">
              {t('privacy.deleteButton')}
            </Button>
          }
          title={t('privacy.deleteConfirmTitle')}
          description={t('privacy.deleteConfirmBody', { email: me.data.email })}
          confirmLabel={t('privacy.deleteButton')}
          tone="danger"
          onConfirm={async () => {
            if (confirmEmail.trim().toLowerCase() !== me.data.email) {
              toast.error(t('privacy.deleteMismatch'));
              throw new Error('mismatch');
            }
            await deleteAccount();
          }}
        >
          <Input value={confirmEmail} onChange={(e) => setConfirmEmail(e.target.value)} placeholder={me.data.email} aria-label={t('auth.email')} />
        </ConfirmDialog>
      </section>
    </div>
  );
}
