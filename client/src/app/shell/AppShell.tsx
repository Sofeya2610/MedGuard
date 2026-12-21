import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import * as D from '@radix-ui/react-dialog';
import {
  ChevronsLeft,
  Database,
  GitMerge,
  History,
  LogOut,
  Menu as MenuIcon,
  Pill,
  Scale,
  Settings2,
  ShieldCheck,
  SunMedium,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { Role } from '@medguard/shared';
import { cn } from '@/shared/lib/cn';
import { useI18n, type MessageKey } from '@/i18n';
import { useAuth } from '@/features/auth/AuthProvider';
import { Wordmark, BrandMark } from './BrandMark';
import { UserMenu } from './UserMenu';
import { RemindersPopover } from './RemindersPopover';

type NavItem = { to: string; label: MessageKey; icon: LucideIcon; tab?: boolean };
type NavGroup = { label?: MessageKey; items: NavItem[] };

const NAV: Record<Role, NavGroup[]> = {
  patient: [
    {
      items: [
        { to: '/today', label: 'nav.today', icon: SunMedium, tab: true },
        { to: '/course', label: 'nav.course', icon: Pill, tab: true },
        { to: '/check', label: 'nav.check', icon: ShieldCheck, tab: true },
        { to: '/history', label: 'nav.history', icon: History, tab: true },
      ],
    },
    { label: 'nav.group.people', items: [{ to: '/care', label: 'nav.caregivers', icon: Users }] },
    { label: 'nav.group.account', items: [{ to: '/settings', label: 'nav.settings', icon: Settings2 }] },
  ],
  caregiver: [
    { items: [{ to: '/care', label: 'nav.patients', icon: Users, tab: true }] },
    { label: 'nav.group.account', items: [{ to: '/settings', label: 'nav.settings', icon: Settings2, tab: true }] },
  ],
  admin: [
    {
      label: 'nav.group.reference',
      items: [
        { to: '/admin/sync', label: 'nav.adminSync', icon: Database, tab: true },
        { to: '/admin/mapping', label: 'nav.adminMapping', icon: GitMerge, tab: true },
        { to: '/admin/rules', label: 'nav.adminRules', icon: Scale, tab: true },
      ],
    },
    { label: 'nav.group.account', items: [{ to: '/settings', label: 'nav.settings', icon: Settings2, tab: true }] },
  ],
};

const COLLAPSE_KEY = 'mg.sidebar.collapsed';

function NavLinks({ groups, collapsed, onNavigate }: { groups: NavGroup[]; collapsed: boolean; onNavigate?: () => void }) {
  const { t } = useI18n();
  return (
    <nav aria-label={t('nav.primary')} className="flex flex-col gap-5">
      {groups.map((g, i) => (
        <div key={i}>
          {g.label &&
            (collapsed ? (
              <div aria-hidden className="mx-auto mb-2 h-px w-6 bg-line-strong" />
            ) : (
              <p className="mb-1.5 px-3 text-[13px] font-semibold text-ink-muted">{t(g.label)}</p>
            ))}
          <ul className="flex flex-col gap-0.5">
            {g.items.map((it) => (
              <li key={it.to}>
                <NavLink
                  to={it.to}
                  onClick={onNavigate}
                  title={collapsed ? t(it.label) : undefined}
                  className={({ isActive }) =>
                    cn(
                      'group relative flex h-11 items-center gap-3 rounded-md text-[15px] font-semibold transition-colors duration-150',
                      collapsed ? 'justify-center px-0' : 'px-3',
                      isActive ? 'bg-surface text-burgundy shadow-soft' : 'text-ink-soft hover:bg-ink/[0.045] hover:text-ink',
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      <span
                        aria-hidden
                        className={cn(
                          'absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-burgundy transition-opacity',
                          isActive ? 'opacity-100' : 'opacity-0',
                          collapsed && 'left-[-12px]',
                        )}
                      />
                      <it.icon className="size-[19px] shrink-0" strokeWidth={isActive ? 2.2 : 1.9} aria-hidden />
                      <span className={cn(collapsed && 'sr-only')}>{t(it.label)}</span>
                    </>
                  )}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export function AppShell() {
  const { user, logout } = useAuth();
  const { t } = useI18n();
  const loc = useLocation();
  const [drawer, setDrawer] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(COLLAPSE_KEY) === '1';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(COLLAPSE_KEY, collapsed ? '1' : '0');
    } catch {
      /* ignore */
    }
  }, [collapsed]);
  useEffect(() => setDrawer(false), [loc.pathname]);

  const role = user?.role ?? 'patient';
  const groups = NAV[role];
  const tabs = groups.flatMap((g) => g.items).filter((i) => i.tab);

  return (
    <div className="min-h-dvh bg-ivory lg:flex">
      <a
        href="#main"
        className="sr-only z-[60] rounded-md bg-burgundy px-4 py-2 font-semibold text-surface focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        {t('nav.skip')}
      </a>

      {/* Desktop / laptop sidebar */}
      <aside
        className={cn(
          'sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-line px-3 pb-4 pt-5 transition-[width] duration-[260ms] ease-[var(--ease-out-soft)] lg:flex',
          collapsed ? 'w-[76px]' : 'w-[264px]',
        )}
      >
        <div className={cn('mb-7 flex items-center', collapsed ? 'justify-center' : 'justify-between px-2')}>
          {collapsed ? <BrandMark /> : <Wordmark />}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-0.5">
          <NavLinks groups={groups} collapsed={collapsed} />
        </div>
        <div className={cn('mt-4 flex flex-col gap-1 border-t border-line pt-4', collapsed && 'items-center')}>
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-expanded={!collapsed}
            className={cn(
              'flex h-11 items-center gap-3 rounded-md text-[15px] font-semibold text-ink-muted hover:bg-ink/[0.045] hover:text-ink',
              collapsed ? 'w-11 justify-center' : 'px-3',
            )}
          >
            <ChevronsLeft className={cn('size-[19px] transition-transform duration-200', collapsed && 'rotate-180')} aria-hidden />
            <span className={cn(collapsed && 'sr-only')}>{collapsed ? t('nav.expand') : t('nav.collapse')}</span>
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar */}
        <header className="sticky top-0 z-30 flex h-16 items-center gap-2 border-b border-line bg-ivory/85 px-4 backdrop-blur-md sm:px-6 lg:px-10">
          <D.Root open={drawer} onOpenChange={setDrawer}>
            <D.Trigger className="-ml-1.5 grid size-11 place-items-center rounded-md text-ink hover:bg-ink/[0.05] lg:hidden">
              <MenuIcon className="size-5" aria-hidden />
              <span className="sr-only">{t('nav.open')}</span>
            </D.Trigger>
            <D.Portal>
              <D.Overlay className="fixed inset-0 z-50 bg-ink/35 backdrop-blur-[2px] data-[state=open]:animate-fade-in lg:hidden" />
              <D.Content className="fixed inset-y-0 left-0 z-50 flex w-[min(88vw,320px)] flex-col bg-ivory px-3 pb-5 pt-4 shadow-lift focus:outline-none data-[state=open]:animate-[fade-in_160ms] lg:hidden">
                <D.Title className="sr-only">{t('nav.primary')}</D.Title>
                <D.Description className="sr-only">MedGuard</D.Description>
                <div className="mb-6 flex items-center justify-between pl-2">
                  <Wordmark />
                  <D.Close className="grid size-11 place-items-center rounded-md text-ink-muted hover:bg-ink/[0.05]">
                    <X className="size-5" aria-hidden />
                    <span className="sr-only">{t('common.close')}</span>
                  </D.Close>
                </div>
                <div className="flex-1 overflow-y-auto">
                  <NavLinks groups={groups} collapsed={false} onNavigate={() => setDrawer(false)} />
                </div>
                <button
                  type="button"
                  onClick={() => void logout()}
                  className="mt-4 flex h-11 items-center gap-3 rounded-md px-3 text-[15px] font-semibold text-ink-soft hover:bg-ink/[0.045]"
                >
                  <LogOut className="size-[19px]" aria-hidden /> {t('nav.logout')}
                </button>
              </D.Content>
            </D.Portal>
          </D.Root>

          <div className="lg:hidden">
            <Wordmark className="[&>span:last-child]:hidden min-[400px]:[&>span:last-child]:inline" />
          </div>

          <div className="ml-auto flex items-center gap-1.5">
            {role === 'patient' && <RemindersPopover />}
            <UserMenu />
          </div>
        </header>

        <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[1240px] flex-1 px-4 pb-28 pt-6 focus:outline-none sm:px-6 sm:pt-8 lg:px-10 lg:pb-16">
          <Outlet />
        </main>
      </div>

      {/* Mobile tab bar: primary daily destinations within one tap */}
      {tabs.length > 1 && (
        <nav
          aria-label={t('nav.tabs')}
          className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden"
        >
          <ul className="mx-auto flex max-w-lg">
            {tabs.slice(0, 5).map((it) => (
              <li key={it.to} className="flex-1">
                <NavLink
                  to={it.to}
                  className={({ isActive }) =>
                    cn(
                      'flex h-16 flex-col items-center justify-center gap-1 text-[12px] font-semibold',
                      isActive ? 'text-burgundy' : 'text-ink-muted',
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      <span className={cn('grid h-7 w-12 place-items-center rounded-full transition-colors', isActive && 'bg-burgundy-100')}>
                        <it.icon className="size-[19px]" strokeWidth={isActive ? 2.2 : 1.9} aria-hidden />
                      </span>
                      {t(it.label)}
                    </>
                  )}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </div>
  );
}

