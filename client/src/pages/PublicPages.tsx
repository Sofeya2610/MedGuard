import { Link } from 'react-router';
import { Compass } from 'lucide-react';
import { DISCLAIMER_UK } from '@medguard/shared';
import { useI18n } from '@/i18n';
import { Wordmark } from '@/app/shell/BrandMark';
import { Button } from '@/shared/ui/button';

export function PrivacyPage() {
  const { t, locale } = useI18n();
  const sections = [1, 2, 3, 4, 5] as const;
  return (
    <div className="min-h-dvh bg-ivory">
      <header className="mx-auto flex max-w-3xl items-center justify-between px-5 py-6">
        <Link to="/" className="rounded-md">
          <Wordmark />
        </Link>
        <Button asChild variant="ghost" size="sm">
          <Link to="/login">{t('auth.login.submit')}</Link>
        </Button>
      </header>
      <main className="mx-auto max-w-3xl px-5 pb-20">
        <h1 className="text-[30px] font-bold leading-tight text-ink sm:text-[36px]">{t('privacyPage.title')}</h1>
        <p className="mt-3 text-base text-ink-muted">{t('privacyPage.subtitle')}</p>
        <div className="mt-8 rounded-lg bg-surface p-5 ring-1 ring-rose sm:p-6">
          <h2 className="text-[17px] font-bold text-burgundy">{t('privacyPage.disclaimer')}</h2>
          <p className="mt-2 text-[15px] leading-relaxed text-ink">{locale === 'uk' ? DISCLAIMER_UK : t('compat.disclaimerShort')}</p>
        </div>
        <div className="mt-10 space-y-8">
          {sections.map((n) => (
            <section key={n}>
              <h2 className="text-lg font-bold text-ink">{t(`privacyPage.s${n}.title`)}</h2>
              <p className="mt-2 max-w-[68ch] text-[15px] leading-relaxed text-ink-soft">{t(`privacyPage.s${n}.body`)}</p>
            </section>
          ))}
        </div>
      </main>
    </div>
  );
}

export function NotFoundPage() {
  const { t } = useI18n();
  return (
    <div className="grid min-h-[60dvh] place-items-center px-5 text-center">
      <div>
        <div className="mx-auto mb-6 grid size-16 place-items-center rounded-full bg-burgundy-100 text-burgundy">
          <Compass className="size-7" aria-hidden />
        </div>
        <p className="tabular text-sm font-bold text-burgundy">404</p>
        <h1 className="mt-1 text-[28px] font-bold text-ink">{t('notFound.title')}</h1>
        <p className="mt-2 text-base text-ink-muted">{t('notFound.body')}</p>
        <Button asChild className="mt-8">
          <Link to="/">{t('notFound.home')}</Link>
        </Button>
      </div>
    </div>
  );
}
