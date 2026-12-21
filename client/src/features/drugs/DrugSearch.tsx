import { useId, useRef, useState } from 'react';
import { Loader2, Pill, Search } from 'lucide-react';
import { cn } from '@/shared/lib/cn';
import { useI18n } from '@/i18n';
import { useDebounced } from '@/shared/hooks/useDebounced';
import { useDrugSearch } from '@/shared/api/queries';
import type { DrugHit } from '@/shared/api/types';

type Props = {
  onSelect: (d: DrugHit) => void;
  debounceMs?: number;
  placeholder?: string;
  autoFocus?: boolean;
  label?: string;
  className?: string;
};

/** Accessible combobox over GET /drugs?q= (Ukrainian, Russian or Latin spelling; fuzzy). */
export function DrugSearch({ onSelect, debounceMs = 300, placeholder, autoFocus, label, className }: Props) {
  const { t } = useI18n();
  const id = useId();
  const listId = `${id}-list`;
  const inputRef = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const dq = useDebounced(q.trim(), debounceMs);
  const query = useDrugSearch(dq);
  const items = dq.length >= 2 ? (query.data?.items ?? []) : [];
  const showList = open && q.trim().length >= 2;

  const choose = (d: DrugHit) => {
    onSelect(d);
    setQ('');
    setOpen(false);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(a + 1, items.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === 'Enter') {
      if (showList && items[active]) {
        e.preventDefault();
        choose(items[active]!);
      }
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  return (
    <div className={cn('relative', className)}>
      {label && (
        <label htmlFor={id} className="mb-1.5 block text-sm font-semibold text-ink">
          {label}
        </label>
      )}
      <div className="relative">
        <Search className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-ink-muted" aria-hidden />
        <input
          ref={inputRef}
          id={id}
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showList && items[active] ? `${listId}-${items[active]!.id}` : undefined}
          autoComplete="off"
          autoFocus={autoFocus}
          value={q}
          placeholder={placeholder ?? t('drugSearch.placeholder')}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
            setActive(0);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onKeyDown={onKeyDown}
          className="h-14 w-full rounded-lg bg-surface pl-12 pr-12 text-[17px] text-ink shadow-[0_0_0_1px_var(--color-line-strong),var(--shadow-soft)] placeholder:text-ink-muted focus:outline-none focus:shadow-[0_0_0_1.5px_var(--color-burgundy),0_0_0_6px_color-mix(in_oklab,var(--color-burgundy)_12%,transparent)]"
        />
        {query.isFetching && <Loader2 className="absolute right-4 top-1/2 size-5 -translate-y-1/2 animate-spin text-burgundy" aria-hidden />}
      </div>

      {showList && (
        <div className="absolute inset-x-0 top-full z-40 mt-2 overflow-hidden rounded-lg bg-surface shadow-lift ring-1 ring-ink/[0.06] animate-rise">
          {query.isError ? (
            <p role="alert" className="px-4 py-4 text-[15px] text-burgundy">
              {t('drugSearch.error')}
            </p>
          ) : dq.length < 2 || (query.isLoading && !query.data) ? (
            <p className="px-4 py-4 text-[15px] text-ink-muted">{t('drugSearch.searching')}</p>
          ) : items.length === 0 ? (
            <p role="status" className="px-4 py-4 text-[15px] text-ink-muted">
              {t('drugSearch.empty', { q: dq })}
            </p>
          ) : (
            <ul id={listId} role="listbox" aria-label={t('drugSearch.results')} className="max-h-80 overflow-y-auto p-1.5">
              {items.map((d, i) => (
                <li
                  key={d.id}
                  id={`${listId}-${d.id}`}
                  role="option"
                  aria-selected={i === active}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    choose(d);
                  }}
                  onMouseEnter={() => setActive(i)}
                  className={cn('flex min-h-12 cursor-pointer items-center gap-3 rounded-md px-3 py-2', i === active && 'bg-burgundy-50')}
                >
                  <span className={cn('grid size-9 shrink-0 place-items-center rounded-sm', i === active ? 'bg-burgundy text-surface' : 'bg-ivory text-burgundy')}>
                    <Pill className="size-[18px]" aria-hidden />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-[15px] font-bold text-ink">{d.tradeName}</span>
                    <span className="block truncate text-sm text-ink-muted">
                      {[d.inn, d.form, d.strength].filter(Boolean).join(', ')}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
