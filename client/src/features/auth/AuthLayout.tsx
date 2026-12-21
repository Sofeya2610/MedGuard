import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Wordmark } from '@/app/shell/BrandMark';
import { useI18n } from '@/i18n';
import { cn } from '@/shared/lib/cn';

/** Decorative: one day of a medication course drawn as the MedGuard day rail. */
function RailArt() {
  const doses = [
    { x: 8 / 24, label: '08:00', state: 'taken' },
    { x: 14 / 24, label: '14:00', state: 'taken' },
    { x: 21 / 24, label: '21:00', state: 'next' },
  ];
  return (
    <div aria-hidden className="relative h-28 w-full">
      <div className="absolute inset-x-0 top-[52px] h-[2px] rounded-full bg-rose/35" />
      <div className="absolute left-0 top-[45px] h-4 w-[72%] rounded-l-full bg-[repeating-linear-gradient(90deg,rgb(217_184_190/0.28)_0_1px,transparent_1px_7px)]" />
      {Array.from({ length: 25 }, (_, h) => (
        <span
          key={h}
          className={cn('absolute top-[46px] w-px -translate-x-1/2 bg-rose/40', h % 6 === 0 ? 'h-[14px]' : 'h-[7px] translate-y-[3px]')}
          style={{ left: `${(h / 24) * 100}%` }}
        />
      ))}
      <div className="absolute top-[6px] flex -translate-x-1/2 flex-col items-center" style={{ left: '72%' }}>
        <span className="size-2.5 rounded-full bg-surface" />
        <span className="h-[36px] w-[2px] bg-surface" />
      </div>
      {doses.map((d) => (
        <div key={d.label} className="absolute top-[45px] flex -translate-x-1/2 flex-col items-center gap-3" style={{ left: `${d.x * 100}%` }}>
          <span
            className={cn(
              'block h-4 w-9 rounded-full',
              d.state === 'taken' ? 'bg-rose' : 'shadow-[inset_0_0_0_2px_var(--color-rose)] [background:linear-gradient(90deg,var(--color-rose)_0_50%,transparent_50%)]',
            )}
          />
          <span className="tabular text-[12px] font-semibold text-rose/90">{d.label}</span>
        </div>
      ))}
    </div>
  );
}

export function AuthLayout({ title, description, children, footer }: { title: string; description?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  const { t, locale, setLocale } = useI18n();
  return (
    <div className="min-h-dvh bg-ivory lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      {/* Brand panel */}
      <aside className="relative hidden overflow-hidden bg-burgundy text-surface lg:flex lg:flex-col lg:justify-between lg:p-12 xl:p-16">
        <div
          aria-hidden
          className="pointer-events-none absolute -right-40 -top-40 size-[520px] rounded-full border border-rose/15"
        />
        <div aria-hidden className="pointer-events-none absolute -right-24 -top-24 size-[360px] rounded-full border border-rose/10" />
        <Link to="/login" className="relative w-fit rounded-md">
          <Wordmark inverted />
        </Link>
        <div className="relative max-w-[30rem]">
          <p className="text-[38px] font-bold leading-[1.12] tracking-[-0.03em] xl:text-[44px]">{t('auth.panel.title')}</p>
          <p className="mt-5 max-w-md text-[17px] leading-relaxed text-rose">{t('auth.panel.body')}</p>
          <div className="mt-12">
            <RailArt />
          </div>
        </div>
        <p className="relative max-w-md text-sm leading-relaxed text-rose/85">{t('auth.panel.disclaimer')}</p>
      </aside>

      {/* Form column */}
      <div className="flex min-h-dvh flex-col">
        <div className="flex items-center justify-between px-5 py-5 sm:px-10">
          <Link to="/login" className="rounded-md lg:invisible">
            <Wordmark />
          </Link>
          <div role="group" aria-label={t('settings.language')} className="flex rounded-md bg-ink/[0.05] p-1 text-sm font-semibold">
            {(['uk', 'en'] as const).map((l) => (
              <button
                key={l}
                type="button"
                aria-pressed={locale === l}
                onClick={() => setLocale(l)}
                className={cn('h-9 min-w-11 rounded-sm px-2.5', locale === l ? 'bg-surface text-ink shadow-soft' : 'text-ink-muted hover:text-ink')}
              >
                {l === 'uk' ? 'Укр' : 'Eng'}
              </button>
            ))}
          </div>
        </div>
        <main className="flex flex-1 items-start justify-center px-5 pb-12 pt-4 sm:items-center sm:px-10 sm:pt-0">
          <div className="w-full max-w-[440px] animate-rise">
            <h1 className="text-[28px] font-bold leading-tight text-ink sm:text-[32px]">{title}</h1>
            {description && <p className="mt-2 text-base text-ink-muted">{description}</p>}
            <div className="mt-8">{children}</div>
            {footer && <div className="mt-8 border-t border-line pt-6 text-[15px] text-ink-muted">{footer}</div>}
          </div>
        </main>
        <p className="px-5 pb-6 text-center text-[13px] text-ink-muted sm:px-10 lg:hidden">{t('auth.panel.disclaimer')}</p>
        <nav className="hidden px-10 pb-6 text-[13px] text-ink-muted lg:block" aria-label={t('auth.legal')}>
          <Link to="/privacy" className="hover:text-ink hover:underline">
            {t('auth.privacyLink')}
          </Link>
        </nav>
      </div>
    </div>
  );
}
