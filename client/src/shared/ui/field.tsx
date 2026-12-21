import { cloneElement, isValidElement, useId, type ReactElement, type ReactNode } from 'react';
import * as LabelPrimitive from '@radix-ui/react-label';
import { cn } from '@/shared/lib/cn';

type FieldProps = {
  label: ReactNode;
  hint?: ReactNode;
  error?: string;
  action?: ReactNode;
  className?: string;
  children: ReactElement<Record<string, unknown>>;
};

/** Label + control + hint/error, wired with aria-describedby and aria-invalid. */
export function Field({ label, hint, error, action, className, children }: FieldProps) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errId = error ? `${id}-err` : undefined;
  const describedBy = [hintId, errId].filter(Boolean).join(' ') || undefined;
  const control = isValidElement(children)
    ? cloneElement(children, { id, 'aria-describedby': describedBy, 'aria-invalid': error ? true : undefined })
    : children;
  return (
    <div className={cn('space-y-1.5', className)}>
      <div className="flex items-baseline justify-between gap-3">
        <LabelPrimitive.Root htmlFor={id} className="text-sm font-semibold text-ink">
          {label}
        </LabelPrimitive.Root>
        {action}
      </div>
      {control}
      {hint && !error && (
        <p id={hintId} className="text-sm text-ink-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errId} role="alert" className="flex items-start gap-1.5 text-sm font-medium text-burgundy">
          <span aria-hidden className="mt-[7px] size-1.5 shrink-0 rounded-full bg-burgundy" />
          {error}
        </p>
      )}
    </div>
  );
}
