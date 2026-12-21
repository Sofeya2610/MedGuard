import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, MailWarning } from 'lucide-react';
import { toast } from 'sonner';
import { useI18n } from '@/i18n';
import { useAuth } from '@/features/auth/AuthProvider';
import { http, toProblem, fieldErrors } from '@/shared/api/http';
import { qk, useMe } from '@/shared/api/queries';
import type { Me } from '@/shared/api/types';
import { supportedTimeZones } from '@/shared/lib/dates';
import { Button } from '@/shared/ui/button';
import { Field } from '@/shared/ui/field';
import { Input, NativeSelect } from '@/shared/ui/input';
import { Spinner } from '@/shared/ui/spinner';
import { ErrorState } from '@/shared/ui/states';
import { SettingsSection } from './SettingsLayout';

export function ProfilePage() {
  const { t, setLocale } = useI18n();
  const { user, setUser } = useAuth();
  const me = useMe();
  const qc = useQueryClient();
  const [fullName, setFullName] = useState('');
  const [timezone, setTimezone] = useState('');
  const [locale, setLoc] = useState<'uk' | 'en'>('uk');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const zones = supportedTimeZones();

  useEffect(() => {
    if (me.data) {
      setFullName(me.data.fullName);
      setTimezone(me.data.timezone);
      setLoc(me.data.locale);
    }
  }, [me.data]);

  if (me.isLoading) return <Spinner />;
  if (me.isError || !me.data) return <ErrorState error={me.error} onRetry={() => me.refetch()} />;
  const dirty = fullName !== me.data.fullName || timezone !== me.data.timezone || locale !== me.data.locale;

  const save = async () => {
    setBusy(true);
    setErrors({});
    try {
      const { data } = await http.patch<Me>('/me', { fullName: fullName.trim(), timezone, locale });
      qc.setQueryData(qk.me, data);
      if (user) setUser({ ...user, fullName: data.fullName, timezone: data.timezone, locale: data.locale });
      setLocale(data.locale);
      if (timezone !== me.data.timezone) void qc.invalidateQueries({ queryKey: ['intake'] });
      toast.success(t('common.saved'));
    } catch (e) {
      const p = toProblem(e);
      setErrors(fieldErrors(p));
      if (!p.errors?.length) toast.error(p.detail ?? t('error.generic'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <SettingsSection
        title={t('settings.profile.title')}
        description={t('settings.profile.subtitle')}
        footer={
          <Button onClick={save} loading={busy} disabled={!dirty || !fullName.trim()}>
            {t('common.save')}
          </Button>
        }
      >
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label={t('auth.fullName')} error={errors.fullName} className="sm:col-span-2">
            <Input value={fullName} maxLength={120} onChange={(e) => setFullName(e.target.value)} autoComplete="name" />
          </Field>
          <div className="space-y-1.5 sm:col-span-2">
            <p className="text-sm font-semibold text-ink">{t('auth.email')}</p>
            <p className="flex flex-wrap items-center gap-2 text-[15px] text-ink">
              {me.data.email}
              {me.data.emailVerified ? (
                <span className="inline-flex items-center gap-1 text-sm font-semibold text-ok">
                  <BadgeCheck className="size-4" aria-hidden /> {t('settings.profile.verified')}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-sm font-semibold text-caution">
                  <MailWarning className="size-4" aria-hidden /> {t('settings.profile.unverified')}
                </span>
              )}
            </p>
          </div>
          <Field label={t('settings.timezone')} hint={t('settings.timezoneHint')} error={errors.timezone}>
            <Input list="tz-list" value={timezone} onChange={(e) => setTimezone(e.target.value)} autoComplete="off" spellCheck={false} />
          </Field>
          <datalist id="tz-list">
            {zones.map((z) => (
              <option key={z} value={z} />
            ))}
          </datalist>
          <Field label={t('settings.language')}>
            <NativeSelect value={locale} onChange={(e) => setLoc(e.target.value as 'uk' | 'en')}>
              <option value="uk">Українська</option>
              <option value="en">English</option>
            </NativeSelect>
          </Field>
        </div>
      </SettingsSection>
    </div>
  );
}
