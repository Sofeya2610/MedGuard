import type { ReactNode } from 'react';
import { CircleAlert, CircleCheck } from 'lucide-react';
import { cn } from '@/shared/lib/cn';

export function FormAlert({ tone = 'error', children }: { tone?: 'error' | 'success' | 'info'; children: ReactNode }) {
  const Icon = tone === 'success' ? CircleCheck : CircleAlert;
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn(
        'flex gap-3 rounded-md p-3.5 text-[15px] leading-snug',
        tone === 'error' && 'bg-burgundy-50 text-ink ring-1 ring-rose',
        tone === 'success' && 'bg-ok-soft text-ink',
        tone === 'info' && 'bg-surface text-ink ring-1 ring-line',
      )}
    >
      <Icon className={cn('mt-px size-5 shrink-0', tone === 'success' ? 'text-ok' : 'text-burgundy')} aria-hidden />
      <div>{children}</div>
    </div>
  );
}
