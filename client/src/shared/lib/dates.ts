export type Locale = 'uk' | 'en';
const tag = (l: Locale) => (l === 'uk' ? 'uk-UA' : 'en-GB');

/** Formats an ISO instant in the user's IANA time zone. */
export function formatDateTime(iso: string, tz: string, locale: Locale): string {
  return new Intl.DateTimeFormat(tag(locale), {
    timeZone: tz,
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
}

export function formatTime(iso: string, tz: string, locale: Locale): string {
  return new Intl.DateTimeFormat(tag(locale), { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
}

export function formatDate(isoOrDate: string, locale: Locale, opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long', year: 'numeric' }): string {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(isoOrDate) ? new Date(`${isoOrDate}T12:00:00Z`) : new Date(isoOrDate);
  return new Intl.DateTimeFormat(tag(locale), { ...opts, timeZone: /^\d{4}-\d{2}-\d{2}$/.test(isoOrDate) ? 'UTC' : undefined }).format(d);
}

/** Minutes since local midnight of an instant in a time zone (for the day rail). */
export function minutesOfDay(iso: string, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(iso));
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0) % 24;
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return h * 60 + m;
}

export function todayIso(tz: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

export function hourOf(iso: string, tz: string): number {
  return Math.floor(minutesOfDay(iso, tz) / 60);
}

export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Kyiv';
  } catch {
    return 'Europe/Kyiv';
  }
}

export function supportedTimeZones(): string[] {
  const anyIntl = Intl as unknown as { supportedValuesOf?: (k: string) => string[] };
  const list = anyIntl.supportedValuesOf?.('timeZone') ?? ['Europe/Kyiv', 'Europe/Warsaw', 'Europe/London', 'UTC'];
  return list.includes('Europe/Kyiv') ? list : ['Europe/Kyiv', ...list];
}
