import { cn } from '@/shared/lib/cn';

/** Shield with a single dose at its centre. */
export function BrandMark({ className, inverted }: { className?: string; inverted?: boolean }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={cn('size-8', className)}>
      <rect width="32" height="32" rx="9" fill={inverted ? '#FFFCF9' : '#762D45'} />
      <path
        d="M16 7.5c3.6 2 6.3 2.6 8.5 2.6v6.2c0 4.7-3.4 7.8-8.5 9.9-5.1-2.1-8.5-5.2-8.5-9.9v-6.2c2.2 0 4.9-.6 8.5-2.6Z"
        fill="none"
        stroke={inverted ? '#762D45' : '#FFFCF9'}
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <circle cx="16" cy="16.5" r="2.4" fill="#D9B8BE" />
    </svg>
  );
}

export function Wordmark({ className, inverted }: { className?: string; inverted?: boolean }) {
  return (
    <span className={cn('flex items-center gap-2.5', className)}>
      <BrandMark inverted={inverted} />
      <span className={cn('text-[19px] font-bold tracking-[-0.02em]', inverted ? 'text-surface' : 'text-ink')}>MedGuard</span>
    </span>
  );
}
