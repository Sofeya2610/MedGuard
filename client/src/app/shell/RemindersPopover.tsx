import * as P from '@radix-ui/react-popover';
import { Link } from 'react-router';
import { Bell, BellRing } from 'lucide-react';
import { useI18n } from '@/i18n';
import { useToday } from '@/shared/api/queries';
import { formatTime } from '@/shared/lib/dates';
import { cn } from '@/shared/lib/cn';

const OPEN = new Set(['planned', 'notified', 'snoozed']);

/** Header bell: today's still-open doses, so a reminder is never more than one click away. */
export function RemindersPopover() {
  const { t, locale } = useI18n();
  const today = useToday();
  const open = (today.data?.items ?? []).filter((e) => OPEN.has(e.status));
  const overdue = open.filter((e) => e.overdue).length;
  const tz = today.data?.timezone ?? 'Europe/Kyiv';
  return (
    <P.Root>
      <P.Trigger className="relative grid size-11 place-items-center rounded-full text-ink-soft hover:bg-ink/[0.05] hover:text-ink">
        {overdue ? <BellRing className="size-5 text-burgundy" aria-hidden /> : <Bell className="size-5" aria-hidden />}
        {open.length > 0 && (
          <span
            className={cn(
              'absolute right-1.5 top-1.5 grid min-w-[18px] place-items-center rounded-full px-1 text-[11px] font-bold leading-[18px] ring-2 ring-ivory',
              overdue ? 'bg-burgundy text-surface' : 'bg-rose text-burgundy-800',
            )}
          >
            {open.length}
          </span>
        )}
        <span className="sr-only">{t('reminders.title')}{open.length ? `: ${open.length}` : ''}</span>
      </P.Trigger>
      <P.Portal>
        <P.Content align="end" sideOffset={8} className="z-50 w-[min(92vw,340px)] rounded-lg bg-surface p-2 shadow-lift ring-1 ring-ink/[0.06] data-[state=open]:animate-rise">
          <div className="flex items-center justify-between px-3 pb-2 pt-2">
            <p className="text-[15px] font-bold text-ink">{t('reminders.title')}</p>
            <Link to="/settings/channels" className="text-sm font-semibold text-burgundy hover:underline">
              {t('reminders.manage')}
            </Link>
          </div>
          {open.length === 0 ? (
            <p className="px-3 pb-4 pt-1 text-sm text-ink-muted">{today.isError ? t('reminders.unavailable') : t('reminders.none')}</p>
          ) : (
            <ul className="max-h-80 overflow-y-auto">
              {open.slice(0, 6).map((e) => (
                <li key={e.id}>
                  <P.Close asChild>
                    <Link to="/today" className="flex items-center gap-3 rounded-md px-3 py-2.5 hover:bg-burgundy-50">
                      <span className={cn('tabular w-12 text-[15px] font-bold', e.overdue ? 'text-burgundy' : 'text-ink')}>
                        {formatTime(e.plannedAt, tz, locale)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-semibold text-ink">{e.drug.name}</span>
                        <span className="block text-sm text-ink-muted">
                          {e.dose.amount} {e.dose.unit}
                          {e.overdue ? ` · ${t('dose.overdue')}` : e.status === 'snoozed' ? ` · ${t('status.snoozed')}` : ''}
                        </span>
                      </span>
                    </Link>
                  </P.Close>
                </li>
              ))}
            </ul>
          )}
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}
