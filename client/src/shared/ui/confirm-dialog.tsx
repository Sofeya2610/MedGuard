import { useState, type ReactNode } from 'react';
import * as D from '@radix-ui/react-dialog';
import { toast } from 'sonner';
import { useI18n } from '@/i18n';
import { toProblem } from '@/shared/api/http';
import { Button } from './button';

type Props = {
  trigger: ReactNode;
  title: string;
  description?: ReactNode;
  confirmLabel: string;
  tone?: 'primary' | 'danger';
  onConfirm: () => Promise<unknown> | void;
  children?: ReactNode;
};

/** Accessible confirmation: focus is trapped, Esc closes and focus returns to the trigger (Radix Dialog). */
export function ConfirmDialog({ trigger, title, description, confirmLabel, tone = 'primary', onConfirm, children }: Props) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const confirm = async () => {
    setBusy(true);
    try {
      await onConfirm();
      setOpen(false);
    } catch (e) {
      // keep the dialog open so the user can correct and retry
      if (!(e instanceof Error && e.message === 'mismatch')) toast.error(toProblem(e).detail ?? t('error.generic'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <D.Root open={open} onOpenChange={(o) => !busy && setOpen(o)}>
      <D.Trigger asChild>{trigger}</D.Trigger>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-50 bg-ink/35 backdrop-blur-[2px] data-[state=open]:animate-fade-in" />
        <D.Content
          role="alertdialog"
          className="fixed left-1/2 top-1/2 z-50 w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-xl bg-surface p-6 shadow-lift focus:outline-none data-[state=open]:animate-rise"
        >
          <D.Title className="text-lg font-bold text-ink">{title}</D.Title>
          <D.Description asChild={!description || typeof description !== 'string'} className="mt-2 text-[15px] text-ink-muted">
            {description ? (typeof description === 'string' ? description : <div>{description}</div>) : <span className="sr-only">{title}</span>}
          </D.Description>
          {children && <div className="mt-4">{children}</div>}
          <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <D.Close asChild>
              <Button variant="ghost" disabled={busy}>
                {t('common.cancel')}
              </Button>
            </D.Close>
            <Button variant="primary" data-tone={tone} loading={busy} onClick={confirm}>
              {confirmLabel}
            </Button>
          </div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
