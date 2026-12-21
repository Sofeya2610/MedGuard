import { useNavigate } from 'react-router';
import { Check, Languages, LogOut, Settings2 } from 'lucide-react';
import { useI18n } from '@/i18n';
import { useAuth } from '@/features/auth/AuthProvider';
import { http } from '@/shared/api/http';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from '@/shared/ui/menu';
import type { Locale } from '@/shared/lib/dates';

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('');
}

export function UserMenu() {
  const { user, logout, setUser } = useAuth();
  const { t, locale, setLocale } = useI18n();
  const nav = useNavigate();
  if (!user) return null;
  const switchLocale = (l: Locale) => {
    setLocale(l);
    // persist on the account too, so emails and PDFs follow the same language
    http.patch('/me', { locale: l }).then((r) => setUser({ ...user, locale: r.data.locale })).catch(() => {});
  };
  return (
    <Menu>
      <MenuTrigger className="flex h-11 items-center gap-2.5 rounded-full py-1 pl-1 pr-1 hover:bg-ink/[0.05] sm:pr-3">
        <span className="grid size-9 place-items-center rounded-full bg-burgundy text-[13px] font-bold text-surface">{initials(user.fullName)}</span>
        <span className="hidden max-w-40 truncate text-sm font-semibold text-ink sm:block">{user.fullName}</span>
        <span className="sr-only">{t('nav.account')}</span>
      </MenuTrigger>
      <MenuContent className="w-64">
        <div className="px-3 pb-2 pt-2.5">
          <p className="truncate text-[15px] font-bold text-ink">{user.fullName}</p>
          <p className="truncate text-sm text-ink-muted">{user.email}</p>
          <p className="mt-1.5 text-[13px] font-semibold text-burgundy">{t(`role.${user.role}`)}</p>
        </div>
        <MenuSeparator />
        <MenuItem onSelect={() => nav('/settings')}>
          <Settings2 aria-hidden /> {t('nav.settings')}
        </MenuItem>
        <MenuSeparator />
        <MenuLabel>
          <Languages className="mr-1.5 inline size-3.5" aria-hidden />
          {t('settings.language')}
        </MenuLabel>
        {(['uk', 'en'] as const).map((l) => (
          <MenuItem key={l} onSelect={() => switchLocale(l)}>
            <span className="w-[18px]">{locale === l && <Check aria-hidden />}</span>
            {l === 'uk' ? 'Українська' : 'English'}
          </MenuItem>
        ))}
        <MenuSeparator />
        <MenuItem onSelect={() => void logout()}>
          <LogOut aria-hidden /> {t('nav.logout')}
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}
