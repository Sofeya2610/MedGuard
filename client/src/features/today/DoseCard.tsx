import { useState } from 'react';
import { AlarmClock, Check, ChevronDown, Soup, SkipForward } from 'lucide-react';
import type { IntakeEvent } from '@/shared/api/types';
import { cn } from '@/shared/lib/cn';
import { useI18n } from '@/i18n';
import { formatTime } from '@/shared/lib/dates';
import { Button } from '@/shared/ui/button';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger } from '@/shared/ui/menu';
import { Dialog, DialogContent } from '@/shared/ui/dialog';
import { Field } from '@/shared/ui/field';
import { Textarea } from '@/shared/ui/input';
import { STATUS_META, isOpen } from './status';

type Props = {
  event: IntakeEvent;
  tz: string;
  readOnly?: boolean;
  busy?: boolean;
  onTake?: () => void;
  onSnooze?: (minutes: 10 | 30 | 60) => void;
  onSkip?: (note?: string) => void;
  showDate?: boolean;
};

export function DoseCard({ event: e, tz, readOnly, busy, onTake, onSnooze, onSkip, showDate }: Props) {
  const { t, locale } = useI18n();
  const [skipOpen, setSkipOpen] = useState(false);
  const [note, setNote] = useState('');
  const meta = STATUS_META[e.status];
  const open = isOpen(e.status);
  const done = e.status === 'taken';
  const time = formatTime(e.plannedAt, tz, locale);

  let statusText = t(meta.label);
  if (e.status === 'taken' && e.takenAt) statusText = t('dose.takenAt', { time: formatTime(e.takenAt, tz, locale) });
  if (e.status === 'snoozed' && e.snoozedUntil) statusText = t('dose.snoozedUntil', { time: formatTime(e.snoozedUntil, tz, locale) });
  if (open && e.overdue) statusText = t('dose.overdueUntil', { time: formatTime(e.deadlineAt, tz, locale) });

  return (
    <article
      aria-label={`${time}, ${e.drug.name}`}
      className={cn(
        'group relative flex flex-wrap items-center gap-x-5 gap-y-3 rounded-lg bg-surface p-4 ring-1 ring-ink/[0.06] transition-shadow sm:p-5',
        open && e.overdue && 'ring-rose shadow-[0_0_0_3px_color-mix(in_oklab,var(--color-rose)_35%,transparent)]',
        done && 'bg-surface/70',
      )}
    >
      <div className="flex min-w-0 flex-[1_1_12rem] items-center gap-4">
        <div className="w-[60px] shrink-0">
          {showDate && (
            <p className="text-[12px] font-semibold text-ink-muted">
              {new Intl.DateTimeFormat(locale === 'uk' ? 'uk-UA' : 'en-GB', { timeZone: tz, day: 'numeric', month: 'short' }).format(new Date(e.plannedAt))}
            </p>
          )}
          <p className={cn('tabular text-[22px] font-bold leading-none tracking-[-0.02em]', done ? 'text-ink-muted' : 'text-ink')}>{time}</p>
        </div>
        <div className="min-w-0 flex-1">
          <h3 className={cn('truncate text-[16px] font-bold', done ? 'text-ink-soft' : 'text-ink')}>{e.drug.name}</h3>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm text-ink-muted">
            <span className="tabular font-semibold text-ink-soft">
              {e.dose.amount} {e.dose.unit}
            </span>
            {e.drug.strength && <span>{e.drug.strength}</span>}
            {e.dose.withFood && (
              <span className="inline-flex items-center gap-1">
                <Soup className="size-3.5" aria-hidden />
                {t('dose.withFood')}
              </span>
            )}
          </p>
        </div>
      </div>

      <p className={cn('flex flex-none items-center gap-1.5 text-sm font-semibold', open && e.overdue ? 'text-burgundy' : meta.tone)}>
        <meta.icon className="size-4 shrink-0" aria-hidden />
        <span>{statusText}</span>
      </p>

      {!readOnly && open && (
        <div className="ml-auto flex w-full gap-2 min-[520px]:w-auto">
          <Button onClick={onTake} loading={busy} className="flex-1 sm:flex-none">
            <Check aria-hidden /> {t('dose.take')}
          </Button>
          <Menu>
            <MenuTrigger asChild>
              <Button variant="secondary" disabled={busy} aria-label={t('dose.more')}>
                <AlarmClock aria-hidden className="sm:hidden" />
                <span className="hidden sm:inline">{t('dose.later')}</span>
                <ChevronDown aria-hidden className="hidden sm:block" />
              </Button>
            </MenuTrigger>
            <MenuContent>
              <MenuLabel>{t('dose.snooze')}</MenuLabel>
              {([10, 30, 60] as const).map((m) => (
                <MenuItem key={m} onSelect={() => onSnooze?.(m)}>
                  <AlarmClock aria-hidden /> {t('dose.snoozeFor', { n: m })}
                </MenuItem>
              ))}
              <div className="my-1.5 h-px bg-line" />
              <MenuItem onSelect={() => setSkipOpen(true)}>
                <SkipForward aria-hidden /> {t('dose.skip')}
              </MenuItem>
            </MenuContent>
          </Menu>
        </div>
      )}

      <Dialog open={skipOpen} onOpenChange={setSkipOpen}>
        <DialogContent title={t('dose.skipTitle', { drug: e.drug.name, time })} description={t('dose.skipHint')}>
          <form
            onSubmit={(ev) => {
              ev.preventDefault();
              onSkip?.(note.trim() || undefined);
              setSkipOpen(false);
              setNote('');
            }}
            className="space-y-5"
          >
            <Field label={t('dose.skipReason')} hint={t('common.optional')}>
              <Textarea value={note} maxLength={500} onChange={(ev) => setNote(ev.target.value)} />
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setSkipOpen(false)}>
                {t('common.cancel')}
              </Button>
              <Button type="submit">{t('dose.skipConfirm')}</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </article>
  );
}
