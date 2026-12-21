import type { ComponentPropsWithoutRef } from 'react';
import * as M from '@radix-ui/react-dropdown-menu';
import { cn } from '@/shared/lib/cn';

export const Menu = M.Root;
export const MenuTrigger = M.Trigger;

export function MenuContent({ className, align = 'end', ...props }: ComponentPropsWithoutRef<typeof M.Content>) {
  return (
    <M.Portal>
      <M.Content
        align={align}
        sideOffset={6}
        className={cn('z-50 min-w-52 rounded-lg bg-surface p-1.5 shadow-lift ring-1 ring-ink/[0.06] data-[state=open]:animate-rise', className)}
        {...props}
      />
    </M.Portal>
  );
}

export function MenuItem({ className, ...props }: ComponentPropsWithoutRef<typeof M.Item>) {
  return (
    <M.Item
      className={cn(
        'flex min-h-11 cursor-pointer select-none items-center gap-2.5 rounded-sm px-3 text-[15px] font-medium text-ink outline-none data-[highlighted]:bg-burgundy-50 data-[highlighted]:text-burgundy [&_svg]:size-[18px] [&_svg]:text-ink-muted data-[highlighted]:[&_svg]:text-burgundy',
        className,
      )}
      {...props}
    />
  );
}

export function MenuLabel({ className, ...props }: ComponentPropsWithoutRef<typeof M.Label>) {
  return <M.Label className={cn('px-3 pb-1 pt-2 text-[13px] font-semibold text-ink-muted', className)} {...props} />;
}

export const MenuSeparator = () => <M.Separator className="my-1.5 h-px bg-line" />;
