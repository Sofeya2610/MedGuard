import { CircleDashed, CircleHelp, Info, OctagonAlert, TriangleAlert, type LucideIcon } from 'lucide-react';
import type { MaxSeverity } from '@medguard/shared';
import { cn } from '@/shared/lib/cn';
import { useI18n, type MessageKey } from '@/i18n';

export const SEVERITY_META: Record<MaxSeverity, { icon: LucideIcon; label: MessageKey; className: string }> = {
  major: { icon: OctagonAlert, label: 'severity.major', className: 'bg-burgundy text-surface' },
  moderate: { icon: TriangleAlert, label: 'severity.moderate', className: 'bg-caution-soft text-caution shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--color-caution)_25%,transparent)]' },
  minor: { icon: Info, label: 'severity.minor', className: 'bg-ink/[0.06] text-ink-soft' },
  unknown: { icon: CircleHelp, label: 'severity.unknown', className: 'text-ink-soft shadow-[inset_0_0_0_1.5px_var(--color-line-strong)] [background:repeating-linear-gradient(135deg,transparent_0_5px,rgb(48_39_43/0.035)_5px_10px)]' },
  none: { icon: CircleDashed, label: 'severity.none', className: 'text-ink-soft shadow-[inset_0_0_0_1px_var(--color-line-strong)]' },
};

/** Severity is always icon + text + colour — never colour alone. */
export function SeverityBadge({ level, size = 'md', className }: { level: MaxSeverity; size?: 'sm' | 'md'; className?: string }) {
  const { t } = useI18n();
  const m = SEVERITY_META[level];
  return (
    <span
      role="status"
      data-severity={level}
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 rounded-xs font-bold',
        size === 'sm' ? 'px-2 py-0.5 text-[13px] [&_svg]:size-3.5' : 'px-2.5 py-1 text-sm [&_svg]:size-4',
        m.className,
        className,
      )}
    >
      <m.icon aria-hidden strokeWidth={2.2} />
      {t(m.label)}
    </span>
  );
}
