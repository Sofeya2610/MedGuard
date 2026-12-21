import { Loader2 } from 'lucide-react';
import { cn } from '@/shared/lib/cn';
import { useI18n } from '@/i18n';

export function Spinner({ className, label }: { className?: string; label?: string }) {
  const { t } = useI18n();
  return (
    <div role="status" className={cn('flex items-center justify-center gap-2 py-10 text-ink-muted', className)}>
      <Loader2 className="size-5 animate-spin text-burgundy" aria-hidden />
      <span className="text-sm">{label ?? t('common.loading')}</span>
    </div>
  );
}
