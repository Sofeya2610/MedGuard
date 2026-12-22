import { useState } from 'react';
import { Bell, CheckCheck } from 'lucide-react';
import { useI18n } from '@/i18n';
import { useAuth } from '@/features/auth/AuthProvider';
import { useInbox, useInboxActions } from '@/shared/api/queries';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { PageHeader } from '@/shared/ui/page-header';
import { Segmented } from '@/shared/ui/segmented';
import { Spinner } from '@/shared/ui/spinner';
import { EmptyState, ErrorState } from '@/shared/ui/states';
import { NotificationItem } from './NotificationItem';

export function NotificationsPage() {
  const { t } = useI18n();
  const { user } = useAuth();
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [page, setPage] = useState(1);
  const q = useInbox(page, filter === 'unread');
  const { read, readAll } = useInboxActions();
  const caregiver = user?.role === 'caregiver';
  const tz = user?.timezone ?? 'Europe/Kyiv';
  return (
    <>
      <PageHeader
        title={t('notif.title')}
        description={t(caregiver ? 'notif.subtitleCaregiver' : 'notif.subtitle')}
        actions={
          <Button variant="secondary" disabled={!q.data?.unread} loading={readAll.isPending} onClick={() => readAll.mutate()}>
            <CheckCheck aria-hidden /> {t('notif.readAll')}
          </Button>
        }
      />
      <Segmented
        className="mb-4"
        label={t('notif.filter')}
        value={filter}
        onChange={(v) => {
          setFilter(v);
          setPage(1);
        }}
        options={[
          { value: 'all', label: t('notif.filterAll') },
          { value: 'unread', label: `${t('notif.filterUnread')}${q.data?.unread ? ` (${q.data.unread})` : ''}` },
        ]}
      />
      <Card className="overflow-hidden">
        {q.isLoading ? (
          <Spinner />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : !q.data?.items.length ? (
          filter === 'unread' ? (
            <EmptyState icon={CheckCheck} title={t('notif.noUnread')} />
          ) : (
            <EmptyState icon={Bell} title={t('notif.none')} description={t(caregiver ? 'notif.noneHintCaregiver' : 'notif.noneHint')} />
          )
        ) : (
          <>
            <ul className="divide-y divide-line">
              {q.data.items.map((n) => (
                <li key={n.id}>
                  <NotificationItem item={n} tz={tz} onOpen={(x) => !x.readAt && read.mutate(x.id)} />
                </li>
              ))}
            </ul>
            {q.data.total > q.data.limit && (
              <div className="flex justify-center gap-3 border-t border-line p-3">
                <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                  {t('common.prev')}
                </Button>
                <Button size="sm" variant="ghost" disabled={page * q.data.limit >= q.data.total} onClick={() => setPage((p) => p + 1)}>
                  {t('common.next')}
                </Button>
              </div>
            )}
          </>
        )}
      </Card>
    </>
  );
}
