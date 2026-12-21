import { NavLink, Outlet } from 'react-router';
import { BellRing, HeartPulse, LockKeyhole, UserRound } from 'lucide-react';
import { useI18n, type MessageKey } from '@/i18n';
import { useAuth } from '@/features/auth/AuthProvider';
import { cn } from '@/shared/lib/cn';
import { PageHeader } from '@/shared/ui/page-header';

export function SettingsLayout() {
  const { t } = useI18n();
  const { user } = useAuth();
  const items: { to: string; label: MessageKey; icon: typeof UserRound; roles: string[] }[] = [
    { to: '/settings/profile', label: 'settings.tab.profile', icon: UserRound, roles: ['patient', 'caregiver', 'admin'] },
    { to: '/settings/health', label: 'settings.tab.health', icon: HeartPulse, roles: ['patient'] },
    { to: '/settings/channels', label: 'settings.tab.channels', icon: BellRing, roles: ['patient', 'caregiver'] },
    { to: '/settings/privacy', label: 'settings.tab.privacy', icon: LockKeyhole, roles: ['patient', 'caregiver', 'admin'] },
  ];
  return (
    <>
      <PageHeader title={t('settings.title')} description={t('settings.subtitle')} />
      <div className="grid gap-6 lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-10">
        <nav aria-label={t('settings.title')} className="-mx-4 overflow-x-auto px-4 lg:mx-0 lg:px-0">
          <ul className="flex gap-1 lg:flex-col">
            {items
              .filter((i) => user && i.roles.includes(user.role))
              .map((i) => (
                <li key={i.to} className="shrink-0">
                  <NavLink
                    to={i.to}
                    className={({ isActive }) =>
                      cn(
                        'flex h-11 items-center gap-2.5 rounded-md px-3 text-[15px] font-semibold transition-colors',
                        isActive ? 'bg-surface text-burgundy shadow-soft' : 'text-ink-soft hover:bg-ink/[0.045] hover:text-ink',
                      )
                    }
                  >
                    <i.icon className="size-[18px]" aria-hidden />
                    {t(i.label)}
                  </NavLink>
                </li>
              ))}
          </ul>
        </nav>
        <div className="min-w-0">
          <Outlet />
        </div>
      </div>
    </>
  );
}

export function SettingsSection({ title, description, children, footer }: { title: string; description?: string; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <section className="rounded-lg bg-surface shadow-soft ring-1 ring-ink/[0.06]">
      <div className="px-5 pt-5 sm:px-7 sm:pt-6">
        <h2 className="text-[17px] font-bold text-ink">{title}</h2>
        {description && <p className="mt-1 max-w-2xl text-[15px] text-ink-muted">{description}</p>}
      </div>
      <div className="px-5 py-5 sm:px-7 sm:py-6">{children}</div>
      {footer && <div className="flex justify-end gap-2 rounded-b-lg border-t border-line bg-ivory/50 px-5 py-3.5 sm:px-7">{footer}</div>}
    </section>
  );
}
