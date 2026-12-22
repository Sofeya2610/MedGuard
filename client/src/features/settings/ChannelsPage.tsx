import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { BellRing, Mail, MonitorSmartphone, Send, Trash2, type LucideIcon } from 'lucide-react';
import { toast } from 'sonner';
import { useI18n } from '@/i18n';
import { http, toProblem } from '@/shared/api/http';
import { qk, useChannels } from '@/shared/api/queries';
import type { Channel, TelegramCode } from '@/shared/api/types';
import { pushSupport, subscribePush, PushError } from '@/shared/lib/push';
import { formatTime } from '@/shared/lib/dates';
import { useAuth } from '@/features/auth/AuthProvider';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { Switch } from '@/shared/ui/controls';
import { Dialog, DialogContent, DialogTrigger } from '@/shared/ui/dialog';
import { Field } from '@/shared/ui/field';
import { Input } from '@/shared/ui/input';
import { Spinner } from '@/shared/ui/spinner';
import { EmptyState, ErrorState } from '@/shared/ui/states';
import { SettingsSection } from './SettingsLayout';

const ICON: Record<Channel['type'], LucideIcon> = { email: Mail, push: MonitorSmartphone, telegram: Send };

function QuietHours({ ch, onSaved }: { ch: Channel; onSaved: () => void }) {
  const { t } = useI18n();
  const [from, setFrom] = useState(ch.quietFrom ?? '');
  const [to, setTo] = useState(ch.quietTo ?? '');
  const dirty = from !== (ch.quietFrom ?? '') || to !== (ch.quietTo ?? '');
  const save = async () => {
    try {
      await http.patch(`/channels/${ch.id}`, { quietFrom: from || null, quietTo: to || null });
      toast.success(t('common.saved'));
      onSaved();
    } catch (e) {
      toast.error(toProblem(e).detail ?? t('error.generic'));
    }
  };
  return (
    <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-line pt-4">
      <p className="w-full text-sm font-semibold text-ink">{t('channels.quiet')}</p>
      <label className="text-sm text-ink-muted">
        <span className="mb-1 block">{t('channels.from')}</span>
        <Input type="time" value={from} onChange={(e) => setFrom(e.target.value)} className="tabular w-32" />
      </label>
      <label className="text-sm text-ink-muted">
        <span className="mb-1 block">{t('channels.to')}</span>
        <Input type="time" value={to} onChange={(e) => setTo(e.target.value)} className="tabular w-32" />
      </label>
      {dirty && (
        <Button size="sm" variant="soft" onClick={save} className="mb-1">
          {t('common.save')}
        </Button>
      )}
    </div>
  );
}

function AddEmailDialog({ onAdded }: { onAdded: () => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [address, setAddress] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await http.post('/channels', { type: 'email', address: address.trim() });
      toast.success(t('channels.emailAdded'));
      setOpen(false);
      setAddress('');
      onAdded();
    } catch (err) {
      const p = toProblem(err);
      setError(p.code === 'channel_exists' ? t('channels.exists') : p.status === 422 ? t('auth.error.email') : (p.detail ?? t('error.generic')));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        <Mail aria-hidden /> {t('channels.addEmail')}
      </Button>
      <DialogContent title={t('channels.addEmail')} description={t('channels.addEmailHint')}>
        <form onSubmit={submit} className="space-y-5" noValidate>
          <Field label={t('auth.email')} error={error}>
            <Input type="email" inputMode="email" value={address} onChange={(e) => setAddress(e.target.value)} autoFocus />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" loading={busy} disabled={!address.trim()}>
              {t('channels.sendLink')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function TelegramDialog({ onDone }: { onDone: () => void }) {
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const [code, setCode] = useState<TelegramCode | null>(null);
  const [busy, setBusy] = useState(false);
  const start = async () => {
    setBusy(true);
    try {
      const { data } = await http.post<TelegramCode>('/channels/telegram/link-code');
      setCode(data);
    } catch (e) {
      toast.error(toProblem(e).detail ?? t('error.generic'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog onOpenChange={(o) => (o ? void start() : (setCode(null), onDone()))}>
      <DialogTriggerButton icon={Send} label={t('channels.addTelegram')} />
      <DialogContent title={t('channels.telegramTitle')} description={t('channels.telegramHint')}>
        {busy || !code ? (
          <Spinner />
        ) : !code.enabled ? (
          <p role="note" className="rounded-md bg-caution-soft p-3.5 text-[15px] text-ink">
            {t('channels.telegramOff')}
          </p>
        ) : (
          <div className="space-y-4">
            {code.botUrl && (
              <Button asChild className="w-full">
                <a href={code.botUrl} target="_blank" rel="noreferrer">
                  <Send aria-hidden /> {t('channels.telegramOpen')}
                </a>
              </Button>
            )}
            <div className="rounded-md bg-ivory p-4 text-center ring-1 ring-line">
              <p className="text-sm text-ink-muted">{t('channels.telegramSend')}</p>
              <p className="tabular mt-2 select-all text-xl font-bold tracking-wide text-ink">/start {code.code}</p>
            </div>
            <p className="text-sm text-ink-muted">
              {t('channels.telegramExpires', { time: formatTime(code.expiresAt, user?.timezone ?? 'Europe/Kyiv', locale) })}
            </p>
            <Button
              variant="secondary"
              className="w-full"
              onClick={() => {
                void navigator.clipboard?.writeText(`/start ${code.code}`);
                toast.success(t('common.copied'));
              }}
            >
              {t('common.copy')}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function DialogTriggerButton({ icon: Icon, label }: { icon: LucideIcon; label: string }) {
  return (
    <DialogTrigger asChild>
      <Button variant="secondary">
        <Icon aria-hidden /> {label}
      </Button>
    </DialogTrigger>
  );
}

export function ChannelsPage() {
  const { t } = useI18n();
  const channels = useChannels();
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: qk.channels });
  const [pushBusy, setPushBusy] = useState(false);
  const support = pushSupport();

  const enablePush = async () => {
    setPushBusy(true);
    try {
      await subscribePush();
      toast.success(t('channels.pushOn'));
      await refresh();
    } catch (e) {
      const reason = e instanceof PushError ? e.reason : 'error';
      toast.error(
        reason === 'denied'
          ? t('channels.pushDenied')
          : reason === 'not_configured'
            ? t('channels.pushNotConfigured')
            : reason === 'unsupported'
              ? t('channels.pushUnsupported')
              : t('error.generic'),
      );
    } finally {
      setPushBusy(false);
    }
  };

  const toggle = async (ch: Channel, enabled: boolean) => {
    qc.setQueryData<Channel[]>(qk.channels, (old) => old?.map((c) => (c.id === ch.id ? { ...c, enabled } : c)));
    try {
      await http.patch(`/channels/${ch.id}`, { enabled });
    } catch (e) {
      toast.error(toProblem(e).detail ?? t('error.generic'));
      await refresh();
    }
  };

  return (
    <SettingsSection title={t('channels.title')} description={t('channels.subtitle')}>
      <div className="mb-6 flex flex-wrap gap-2">
        <AddEmailDialog onAdded={() => void refresh()} />
        <Button variant="secondary" onClick={enablePush} loading={pushBusy} disabled={support !== 'supported'}>
          <BellRing aria-hidden /> {t('channels.enablePush')}
        </Button>
        <TelegramDialog onDone={() => void refresh()} />
      </div>
      {support === 'ios-not-installed' && (
        <p role="note" className="mb-5 rounded-md bg-caution-soft p-3.5 text-[15px] text-ink">
          {t('channels.iosHint')}
        </p>
      )}

      {channels.isLoading ? (
        <Spinner />
      ) : channels.isError ? (
        <ErrorState error={channels.error} onRetry={() => channels.refetch()} />
      ) : !channels.data?.length ? (
        <EmptyState icon={BellRing} title={t('channels.empty.title')} description={t('channels.empty.body')} className="py-8" />
      ) : (
        <ul className="space-y-3">
          {channels.data.map((ch) => {
            const Icon = ICON[ch.type];
            return (
              <li key={ch.id} className="rounded-md bg-ivory/50 p-4 ring-1 ring-line">
                <div className="flex items-center gap-3.5">
                  <span className="grid size-10 shrink-0 place-items-center rounded-md bg-surface text-burgundy ring-1 ring-line">
                    <Icon className="size-[18px]" aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[15px] font-bold text-ink">{t(`channels.type.${ch.type}`)}</p>
                    <p className="truncate text-sm text-ink-muted">{ch.address ?? '—'}</p>
                  </div>
                  {ch.verified ? <Badge tone="ok">{t('channels.verified')}</Badge> : <Badge tone="caution">{t('channels.pending')}</Badge>}
                  <Switch checked={ch.enabled} onCheckedChange={(v) => toggle(ch, v)} aria-label={t('channels.enabledFor', { type: t(`channels.type.${ch.type}`) })} />
                  <ConfirmDialog
                    trigger={
                      <Button variant="ghost" size="icon">
                        <Trash2 aria-hidden />
                        <span className="sr-only">{t('channels.remove')}</span>
                      </Button>
                    }
                    title={t('channels.removeTitle')}
                    description={t('channels.removeBody')}
                    confirmLabel={t('channels.remove')}
                    tone="danger"
                    onConfirm={async () => {
                      await http.delete(`/channels/${ch.id}`);
                      await refresh();
                    }}
                  />
                </div>
                <QuietHours ch={ch} onSaved={() => void refresh()} />
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-5 text-sm text-ink-muted">{t('channels.note')}</p>
    </SettingsSection>
  );
}
