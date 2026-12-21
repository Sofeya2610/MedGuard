import type { ReactNode } from 'react';
import { RotateCcw, type LucideIcon } from 'lucide-react';
import { cn } from '@/shared/lib/cn';
import { useI18n } from '@/i18n';
import { toProblem } from '@/shared/api/http';
import { Button } from './button';

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
}: {
  icon: LucideIcon;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <section role="status" className={cn('flex flex-col items-center px-6 py-12 text-center', className)}>
      <div className="relative mb-5 grid size-14 place-items-center rounded-full bg-burgundy-50 text-burgundy">
        <span aria-hidden className="absolute inset-[-6px] rounded-full border border-dashed border-rose" />
        <Icon className="size-6" aria-hidden strokeWidth={1.75} />
      </div>
      <h3 className="text-base font-bold text-ink">{title}</h3>
      {description && <p className="mt-1.5 max-w-sm text-[15px] text-ink-muted">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
    </section>
  );
}

export function ErrorState({ error, onRetry, className }: { error: unknown; onRetry?: () => void; className?: string }) {
  const { t } = useI18n();
  const p = toProblem(error);
  const message = p.status === 0 ? t('error.network') : p.status === 403 ? t('error.forbidden') : p.status === 404 ? t('error.notFound') : t('error.generic');
  return (
    <section role="alert" className={cn('flex flex-col items-center px-6 py-10 text-center', className)}>
      <p className="text-base font-bold text-ink">{message}</p>
      {p.detail && p.status !== 0 && <p className="mt-1 max-w-md text-sm text-ink-muted">{p.detail}</p>}
      {onRetry && (
        <Button variant="secondary" size="sm" className="mt-4" onClick={onRetry}>
          <RotateCcw aria-hidden /> {t('common.retry')}
        </Button>
      )}
    </section>
  );
}
