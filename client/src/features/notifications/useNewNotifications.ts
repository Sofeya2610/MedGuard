import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useI18n } from '@/i18n';
import type { InboxItem } from '@/shared/api/types';
import { describeInbox } from './describe';

/** Announces entries that arrive while the app is open, and refreshes the screens they are about. */
export function useNewNotifications(items: InboxItem[] | undefined, tz: string) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!items) return;
    const first = seen.current === null;
    const known = (seen.current ??= new Set());
    const fresh = items.filter((n) => !known.has(n.id));
    items.forEach((n) => known.add(n.id));
    const unread = fresh.filter((n) => !n.readAt);
    if (first || !fresh.length) return; // what was there on arrival is shown by the badge only
    void qc.invalidateQueries({ queryKey: ['intake'] });
    void qc.invalidateQueries({ queryKey: ['care'] });
    void qc.invalidateQueries({ queryKey: ['adherence'] });
    if (unread.length === 1) {
      const d = describeInbox(unread[0]!, t, tz, locale);
      toast(d.title, { description: d.body, duration: 10_000, action: { label: t('common.show'), onClick: () => navigate(d.href) } });
    } else if (unread.length > 1) {
      toast(t('notif.new', { n: unread.length }), { duration: 10_000, action: { label: t('common.show'), onClick: () => navigate('/notifications') } });
    }
  }, [items, tz, t, locale, qc, navigate]);
}
