import { AlarmClock, BellRing, CheckCircle2, Circle, MinusCircle, XCircle, type LucideIcon } from 'lucide-react';
import type { IntakeStatus } from '@medguard/shared';
import type { MessageKey } from '@/i18n';

export const STATUS_META: Record<IntakeStatus, { icon: LucideIcon; label: MessageKey; tone: string }> = {
  planned: { icon: Circle, label: 'status.planned', tone: 'text-ink-muted' },
  notified: { icon: BellRing, label: 'status.notified', tone: 'text-burgundy' },
  snoozed: { icon: AlarmClock, label: 'status.snoozed', tone: 'text-caution' },
  taken: { icon: CheckCircle2, label: 'status.taken', tone: 'text-ok' },
  skipped: { icon: MinusCircle, label: 'status.skipped', tone: 'text-ink-muted' },
  missed: { icon: XCircle, label: 'status.missed', tone: 'text-burgundy' },
};

export const OPEN_STATUSES: IntakeStatus[] = ['planned', 'notified', 'snoozed'];
export const isOpen = (s: IntakeStatus) => OPEN_STATUSES.includes(s);
