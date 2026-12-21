import type { HTMLAttributes } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/shared/lib/cn';

const badge = cva('inline-flex items-center gap-1.5 rounded-xs px-2 py-0.5 text-[13px] font-semibold leading-5 [&_svg]:size-3.5', {
  variants: {
    tone: {
      neutral: 'bg-ink/[0.06] text-ink-soft',
      brand: 'bg-burgundy-100 text-burgundy',
      solid: 'bg-burgundy text-surface',
      ok: 'bg-ok-soft text-ok',
      caution: 'bg-caution-soft text-caution',
      outline: 'text-ink-soft shadow-[inset_0_0_0_1px_var(--color-line-strong)]',
    },
  },
  defaultVariants: { tone: 'neutral' },
});

export function Badge({ className, tone, ...props }: HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badge>) {
  return <span className={cn(badge({ tone }), className)} {...props} />;
}
