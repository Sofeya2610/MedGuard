import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { http, toProblem } from '@/shared/api/http';
import { qk } from '@/shared/api/queries';
import type { IntakeEvent, TodayResponse } from '@/shared/api/types';
import { useI18n } from '@/i18n';

type Action = { kind: 'take' } | { kind: 'snooze'; minutes: 10 | 30 | 60 } | { kind: 'skip'; note?: string };

/** Take / snooze / skip with an optimistic update of “today” and rollback on conflict (409). */
export function useIntakeActions() {
  const qc = useQueryClient();
  const { t } = useI18n();
  const [busyId, setBusyId] = useState<string | null>(null);

  const run = async (e: IntakeEvent, a: Action) => {
    setBusyId(e.id);
    const prev = qc.getQueryData<TodayResponse>(qk.today);
    const now = new Date();
    const patch: Partial<IntakeEvent> =
      a.kind === 'take'
        ? { status: 'taken', takenAt: now.toISOString(), overdue: false }
        : a.kind === 'skip'
          ? { status: 'skipped', overdue: false }
          : { status: 'snoozed', snoozedUntil: new Date(now.getTime() + a.minutes * 60_000).toISOString() };
    if (prev) qc.setQueryData<TodayResponse>(qk.today, { ...prev, items: prev.items.map((x) => (x.id === e.id ? { ...x, ...patch } : x)) });
    try {
      const body = a.kind === 'snooze' ? { minutes: a.minutes } : a.kind === 'skip' ? { note: a.note } : {};
      await http.post(`/intake/${e.id}/${a.kind}`, body);
      toast.success(
        a.kind === 'take' ? t('dose.toast.taken', { drug: e.drug.name }) : a.kind === 'skip' ? t('dose.toast.skipped') : t('dose.toast.snoozed', { n: a.minutes }),
      );
    } catch (err) {
      if (prev) qc.setQueryData(qk.today, prev);
      const p = toProblem(err);
      toast.error(p.status === 409 ? t('dose.toast.conflict') : t('error.generic'));
    } finally {
      setBusyId(null);
      void qc.invalidateQueries({ queryKey: ['intake'] });
      void qc.invalidateQueries({ queryKey: ['adherence'] });
      void qc.invalidateQueries({ queryKey: ['inbox'] });
    }
  };
  return { run, busyId };
}
