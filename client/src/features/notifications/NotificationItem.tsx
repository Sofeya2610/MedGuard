import { Link } from 'react-router';
import { cn } from '@/shared/lib/cn';
import { useI18n } from '@/i18n';
import type { InboxItem } from '@/shared/api/types';
import { formatDateTime } from '@/shared/lib/dates';
import { describeInbox, type Tone } from './describe';

const TONE: Record<Tone, string> = {
  ok: 'bg-ok-soft text-ok',
  alert: 'bg-burgundy-100 text-burgundy',
  neutral: 'bg-ink/[0.06] text-ink-soft',
};

/** One feed entry: used in the header popover and on the notifications page. */
export function NotificationItem({ item, tz, onOpen, compact }: { item: InboxItem; tz: string; onOpen: (n: InboxItem) => void; compact?: boolean }) {
  const { t, locale } = useI18n();
  const d = describeInbox(item, t, tz, locale);
  const unread = !item.readAt;
  return (
    <Link to={d.href} onClick={() => onOpen(item)} className={cn('flex items-start gap-3 hover:bg-burgundy-50', compact ? 'rounded-md px-3 py-2.5' : 'px-5 py-4 sm:px-6')}>
      <span className={cn('grid size-9 shrink-0 place-items-center rounded-full', TONE[d.tone])}>
        <d.icon className="size-[18px]" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn('block text-[15px] text-ink', unread ? 'font-bold' : 'font-semibold')}>{d.title}</span>
        <span className="block text-sm text-ink-muted">{d.body}</span>
        <time dateTime={item.createdAt} className="tabular mt-0.5 block text-[13px] text-ink-muted">
          {formatDateTime(item.createdAt, tz, locale)}
        </time>
      </span>
      {unread && (
        <span className="mt-1.5 size-2.5 shrink-0 rounded-full bg-burgundy">
          <span className="sr-only">{t('notif.unreadMark')}</span>
        </span>
      )}
    </Link>
  );
}
