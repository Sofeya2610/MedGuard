import { forwardRef, type InputHTMLAttributes, type TextareaHTMLAttributes, type SelectHTMLAttributes } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/shared/lib/cn';

const field =
  'w-full rounded-md bg-surface text-[16px] text-ink shadow-[0_0_0_1px_var(--color-line-strong)] transition-[box-shadow,background-color] duration-150 placeholder:text-ink-muted hover:shadow-[0_0_0_1px_color-mix(in_oklab,var(--color-ink)_28%,var(--color-ivory))] focus:outline-none focus-visible:outline-none focus:shadow-[0_0_0_1.5px_var(--color-burgundy),0_0_0_5px_color-mix(in_oklab,var(--color-burgundy)_12%,transparent)] disabled:cursor-not-allowed disabled:bg-ivory disabled:opacity-70 aria-[invalid=true]:shadow-[0_0_0_1.5px_var(--color-burgundy)] aria-[invalid=true]:bg-burgundy-50';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...props }, ref) => (
  <input ref={ref} className={cn(field, 'h-11 px-3.5', className)} {...props} />
));
Input.displayName = 'Input';

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...props }, ref) => (
  <textarea ref={ref} className={cn(field, 'min-h-24 px-3.5 py-2.5 leading-relaxed', className)} {...props} />
));
Textarea.displayName = 'Textarea';

/** Native select: best keyboard/screen-reader/mobile behaviour, styled to match inputs. */
export const NativeSelect = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(({ className, children, ...props }, ref) => (
  <div className="relative">
    <select ref={ref} className={cn(field, 'h-11 appearance-none pl-3.5 pr-10', className)} {...props}>
      {children}
    </select>
    <ChevronDown className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-ink-muted" aria-hidden />
  </div>
));
NativeSelect.displayName = 'NativeSelect';
