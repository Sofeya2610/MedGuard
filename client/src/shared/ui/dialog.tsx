import type { ReactNode } from 'react';
import * as D from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn } from '@/shared/lib/cn';
import { useI18n } from '@/i18n';

export const Dialog = D.Root;
export const DialogTrigger = D.Trigger;
export const DialogClose = D.Close;

export function DialogContent({
  title,
  description,
  children,
  className,
  side,
}: {
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
  side?: 'center' | 'right';
}) {
  const { t } = useI18n();
  const panel =
    side === 'right'
      ? 'right-0 top-0 h-dvh w-full max-w-[480px] rounded-l-xl data-[state=open]:animate-[rise_220ms_var(--ease-out-soft)]'
      : 'left-1/2 top-1/2 w-[calc(100vw-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 rounded-xl data-[state=open]:animate-rise';
  return (
    <D.Portal>
      <D.Overlay className="fixed inset-0 z-50 bg-ink/35 backdrop-blur-[2px] data-[state=open]:animate-fade-in" />
      <D.Content
        className={cn('fixed z-50 flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden bg-surface shadow-lift focus:outline-none', panel, className)}
      >
        <div className="flex items-start justify-between gap-4 px-6 pb-2 pt-6">
          <div className="min-w-0">
            <D.Title className="text-lg font-bold leading-snug text-ink">{title}</D.Title>
            {description ? (
              <D.Description className="mt-1 text-[15px] text-ink-muted">{description}</D.Description>
            ) : (
              <D.Description className="sr-only">{typeof title === 'string' ? title : ''}</D.Description>
            )}
          </div>
          <D.Close className="-mr-2 -mt-1 grid size-11 shrink-0 place-items-center rounded-md text-ink-muted hover:bg-ink/[0.05] hover:text-ink">
            <X className="size-5" aria-hidden />
            <span className="sr-only">{t('common.close')}</span>
          </D.Close>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6 pt-2">{children}</div>
      </D.Content>
    </D.Portal>
  );
}
