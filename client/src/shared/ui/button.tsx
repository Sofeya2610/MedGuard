import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { Loader2 } from 'lucide-react';
import { cn } from '@/shared/lib/cn';

export const buttonVariants = cva(
  'relative inline-flex select-none items-center justify-center gap-2 whitespace-nowrap font-semibold transition-[background-color,color,box-shadow,transform] duration-150 ease-out active:translate-y-px disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-[18px] [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        primary:
          'bg-burgundy text-surface shadow-[inset_0_1px_0_rgb(255_255_255/0.12),0_1px_2px_rgb(78_28_44/0.3)] hover:bg-burgundy-700 active:bg-burgundy-800',
        secondary: 'bg-surface text-ink shadow-hair hover:bg-burgundy-50 hover:shadow-[0_0_0_1px_var(--color-rose)]',
        soft: 'bg-burgundy-100 text-burgundy hover:bg-rose-soft',
        ghost: 'text-ink-soft hover:bg-ink/[0.05] hover:text-ink',
        link: 'h-auto px-0 text-burgundy underline-offset-4 hover:underline',
        danger: 'bg-surface text-burgundy shadow-[0_0_0_1px_var(--color-rose)] hover:bg-burgundy hover:text-surface',
      },
      size: {
        sm: 'h-9 rounded-sm px-3 text-sm',
        md: 'h-11 rounded-md px-4 text-[15px]',
        lg: 'h-12 rounded-md px-5 text-base',
        icon: 'size-11 rounded-md',
      },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  },
);

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> &
  VariantProps<typeof buttonVariants> & { asChild?: boolean; loading?: boolean };

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild, loading, disabled, children, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp
        ref={ref}
        className={cn(buttonVariants({ variant, size }), className)}
        disabled={asChild ? undefined : disabled || loading}
        aria-busy={loading || undefined}
        {...props}
      >
        {asChild ? (
          children
        ) : (
          <>
            {loading && <Loader2 className="animate-spin" aria-hidden />}
            {children}
          </>
        )}
      </Comp>
    );
  },
);
Button.displayName = 'Button';
