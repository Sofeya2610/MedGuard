import { useState } from 'react';
import * as P from '@radix-ui/react-popover';
import { Link } from 'react-router';
import { Bell, BellRing } from 'lucide-react';
import { useI18n } from '@/i18n';
import { useAuth } from '@/features/auth/AuthProvider';
import { NotificationItem } from '@/features/notifications/NotificationItem';
import { useNewNotifications } from '@/features/notifications/useNewNotifications';
import { useInbox, useInboxActions } from '@/shared/api/queries';

/** Header bell for patients and caregivers: the latest feed entries, one click away from every screen. */
export function RemindersPopover() {
  const { t } = useI18n();
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const inbox = useInbox(1, false, 6);
  const { read, readAll } = useInboxActions();
  const tz = user?.timezone ?? 'Europe/Kyiv';
  const unread = inbox.data?.unread ?? 0;
  const items = inbox.data?.items ?? [];
  useNewNotifications(inbox.data?.items, tz);
  return (
    <P.Root open={open} onOpenChange={setOpen}>
      <P.Trigger className="relative grid size-11 place-items-center rounded-full text-ink-soft hover:bg-ink/[0.05] hover:text-ink">
        {unread ? <BellRing className="size-5 text-burgundy" aria-hidden /> : <Bell className="size-5" aria-hidden />}
        {unread > 0 && (
          <span aria-hidden className="absolute right-1 top-1.5 grid min-w-[18px] place-items-center rounded-full bg-burgundy px-1 text-[11px] font-bold leading-[18px] text-surface ring-2 ring-ivory">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
        <span className="sr-only">
          {t('notif.title')}
          {unread ? `, ${t('notif.unreadCount', { n: unread })}` : ''}
        </span>
      </P.Trigger>
      <P.Portal>
        <P.Content align="end" sideOffset={8} className="z-50 w-[min(94vw,380px)] rounded-lg bg-surface p-2 shadow-lift ring-1 ring-ink/[0.06] data-[state=open]:animate-rise">
          <div className="flex items-center justify-between gap-3 px-3 pb-2 pt-2">
            <p className="text-[15px] font-bold text-ink">{t('notif.title')}</p>
            {unread > 0 && (
              <button type="button" onClick={() => readAll.mutate()} className="text-sm font-semibold text-burgundy hover:underline">
                {t('notif.readAll')}
              </button>
            )}
          </div>
          {items.length === 0 ? (
            <p className="px-3 pb-3 pt-1 text-sm text-ink-muted">{inbox.isError ? t('notif.unavailable') : t('notif.none')}</p>
          ) : (
            <ul className="max-h-[60vh] overflow-y-auto">
              {items.map((n) => (
                <li key={n.id}>
                  <NotificationItem
                    compact
                    item={n}
                    tz={tz}
                    onOpen={(x) => {
                      if (!x.readAt) read.mutate(x.id);
                      setOpen(false);
                    }}
                  />
                </li>
              ))}
            </ul>
          )}
          <div className="mt-1 flex items-center justify-between border-t border-line px-3 pb-1 pt-2.5 text-sm font-semibold text-burgundy">
            <Link to="/notifications" onClick={() => setOpen(false)} className="hover:underline">
              {t('notif.all')}
            </Link>
            <Link to="/settings/channels" onClick={() => setOpen(false)} className="hover:underline">
              {t('notif.channels')}
            </Link>
          </div>
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}
