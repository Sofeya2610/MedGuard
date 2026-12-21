import { useState } from 'react';
import { Outlet } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { Lock } from 'lucide-react';
import { useI18n } from '@/i18n';
import { http } from '@/shared/api/http';
import { qk, useMe } from '@/shared/api/queries';
import { Button } from '@/shared/ui/button';
import { Checkbox } from '@/shared/ui/controls';
import { Card } from '@/shared/ui/card';
import { Spinner } from '@/shared/ui/spinner';
import { ErrorState } from '@/shared/ui/states';

export const HEALTH_CONSENT_VERSION = '1';

/** Patient medical screens need an active health-data consent (the API answers 403 consent_required otherwise). */
export function ConsentGate() {
  const { t } = useI18n();
  const me = useMe();
  const qc = useQueryClient();
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  if (me.isLoading) return <Spinner />;
  if (me.isError) return <ErrorState error={me.error} onRetry={() => me.refetch()} />;
  if (me.data?.consents.some((c) => c.type === 'health_data')) return <Outlet />;

  const grant = async () => {
    setBusy(true);
    try {
      await http.post('/me/consents', { type: 'health_data', version: HEALTH_CONSENT_VERSION });
      await qc.invalidateQueries({ queryKey: qk.me });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="mx-auto mt-4 max-w-xl p-6 sm:p-8">
      <div className="mb-5 grid size-12 place-items-center rounded-full bg-burgundy-100 text-burgundy">
        <Lock className="size-5" aria-hidden />
      </div>
      <h1 className="text-2xl font-bold text-ink">{t('consent.title')}</h1>
      <p className="mt-2 text-[15px] text-ink-soft">{t('consent.body')}</p>
      <ul className="mt-4 list-disc space-y-1.5 pl-5 text-[15px] text-ink-soft marker:text-rose">
        <li>{t('consent.point1')}</li>
        <li>{t('consent.point2')}</li>
        <li>{t('consent.point3')}</li>
      </ul>
      <label className="mt-6 flex cursor-pointer items-start gap-3">
        <Checkbox checked={agree} onCheckedChange={(v) => setAgree(v === true)} className="mt-0.5" />
        <span className="text-[15px] font-semibold text-ink">{t('consent.checkbox')}</span>
      </label>
      <Button className="mt-6 w-full sm:w-auto" disabled={!agree} loading={busy} onClick={grant}>
        {t('consent.grant')}
      </Button>
    </Card>
  );
}
