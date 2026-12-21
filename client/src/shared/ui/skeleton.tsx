import { cn } from '@/shared/lib/cn';

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={cn(
        'animate-shimmer rounded-md bg-[linear-gradient(90deg,var(--color-ivory-deep)_0%,var(--color-ivory)_50%,var(--color-ivory-deep)_100%)] bg-[length:200%_100%]',
        className,
      )}
    />
  );
}
