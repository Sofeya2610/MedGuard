import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Plus, Search, X } from 'lucide-react';
import { toast } from 'sonner';
import { useI18n } from '@/i18n';
import { http, toProblem } from '@/shared/api/http';
import { qk, useConditions, useHealthProfile } from '@/shared/api/queries';
import type { HealthProfile } from '@/shared/api/types';
import { useDebounced } from '@/shared/hooks/useDebounced';
import { Button } from '@/shared/ui/button';
import { Field } from '@/shared/ui/field';
import { Input, NativeSelect } from '@/shared/ui/input';
import { Spinner } from '@/shared/ui/spinner';
import { ErrorState } from '@/shared/ui/states';
import { SettingsSection } from './SettingsLayout';

/** Resolves the display name of an ICD-10 code that was loaded from the profile. */
function ConditionName({ code }: { code: string }) {
  const { locale } = useI18n();
  const q = useConditions(code);
  const hit = q.data?.items.find((c) => c.code === code);
  if (!hit) return null;
  return <span className="max-w-56 truncate font-medium text-ink-soft">{locale === 'uk' ? hit.nameUk : hit.nameEn}</span>;
}

function Chip({ children, onRemove, removeLabel }: { children: React.ReactNode; onRemove: () => void; removeLabel: string }) {
  return (
    <span className="inline-flex h-9 items-center gap-1 rounded-sm bg-burgundy-50 pl-3 pr-1 text-sm font-semibold text-ink ring-1 ring-rose">
      {children}
      <button type="button" onClick={onRemove} className="grid size-7 place-items-center rounded-xs text-ink-muted hover:bg-rose-soft hover:text-burgundy">
        <X className="size-3.5" aria-hidden />
        <span className="sr-only">{removeLabel}</span>
      </button>
    </span>
  );
}

/** ICD-10 search (GET /conditions?q=) with chips. */
export function ConditionsPicker({ value, onChange, names }: { value: string[]; onChange: (v: string[]) => void; names: Map<string, string> }) {
  const { t, locale } = useI18n();
  const [q, setQ] = useState('');
  const dq = useDebounced(q.trim(), 250);
  const res = useConditions(dq);
  return (
    <div className="space-y-3">
      {value.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {value.map((c) => (
            <Chip key={c} onRemove={() => onChange(value.filter((x) => x !== c))} removeLabel={t('common.removeItem', { item: c })}>
              <span className="tabular text-burgundy">{c}</span>
              {names.get(c) ? <span className="max-w-56 truncate font-medium text-ink-soft">{names.get(c)}</span> : <ConditionName code={c} />}
            </Chip>
          ))}
        </div>
      )}
      <div className="relative">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-ink-muted" aria-hidden />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('health.conditionsSearch')} className="pl-10" aria-label={t('health.conditionsSearch')} />
      </div>
      {dq && (
        <ul className="max-h-60 overflow-y-auto rounded-md bg-surface ring-1 ring-line" aria-label={t('drugSearch.results')}>
          {res.isLoading ? (
            <li className="px-4 py-3 text-sm text-ink-muted">{t('common.loading')}</li>
          ) : !res.data?.items.length ? (
            <li className="px-4 py-3 text-sm text-ink-muted">{t('health.conditionsEmpty')}</li>
          ) : (
            res.data.items.map((c) => {
              const name = locale === 'uk' ? c.nameUk : c.nameEn;
              const chosen = value.includes(c.code);
              return (
                <li key={c.code}>
                  <button
                    type="button"
                    disabled={chosen}
                    onClick={() => {
                      names.set(c.code, name);
                      onChange([...value, c.code]);
                      setQ('');
                    }}
                    className="flex min-h-11 w-full items-center gap-3 px-4 py-2 text-left text-[15px] hover:bg-burgundy-50 disabled:opacity-50"
                  >
                    <span className="tabular w-12 font-bold text-burgundy">{c.code}</span>
                    <span className="flex-1 text-ink">{name}</span>
                    {!chosen && <Plus className="size-4 text-ink-muted" aria-hidden />}
                  </button>
                </li>
              );
            })
          )}
        </ul>
      )}
    </div>
  );
}

export function HealthProfilePage() {
  const { t } = useI18n();
  const hp = useHealthProfile();
  const qc = useQueryClient();
  const [draft, setDraft] = useState<HealthProfile | null>(null);
  const [allergy, setAllergy] = useState('');
  const [busy, setBusy] = useState(false);
  const [names] = useState(() => new Map<string, string>());
  useEffect(() => {
    if (hp.data && !draft) setDraft(hp.data);
  }, [hp.data, draft]);
  if (hp.isLoading || (!draft && !hp.isError)) return <Spinner />;
  if (hp.isError || !draft) return <ErrorState error={hp.error} onRetry={() => hp.refetch()} />;
  const set = <K extends keyof HealthProfile>(k: K, v: HealthProfile[K]) => setDraft({ ...draft, [k]: v });
  const addAllergy = () => {
    const a = allergy.trim();
    if (a && !draft.allergies.includes(a)) set('allergies', [...draft.allergies, a]);
    setAllergy('');
  };
  const save = async () => {
    setBusy(true);
    try {
      const { data } = await http.put<HealthProfile>('/me/health-profile', {
        birthDate: draft.birthDate || null,
        sex: draft.sex || null,
        conditions: draft.conditions,
        allergies: draft.allergies,
      });
      qc.setQueryData(qk.health, data);
      setDraft(data);
      void qc.invalidateQueries({ queryKey: ['preview-check'] });
      toast.success(t('health.saved'));
    } catch (e) {
      toast.error(toProblem(e).detail ?? t('error.generic'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <SettingsSection
      title={t('health.title')}
      description={t('health.subtitle')}
      footer={
        <Button onClick={save} loading={busy}>
          {t('common.save')}
        </Button>
      }
    >
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label={t('health.birthDate')}>
          <Input type="date" value={draft.birthDate ?? ''} onChange={(e) => set('birthDate', e.target.value || null)} />
        </Field>
        <Field label={t('health.sex')}>
          <NativeSelect value={draft.sex ?? ''} onChange={(e) => set('sex', (e.target.value || null) as HealthProfile['sex'])}>
            <option value="">{t('health.sex.none')}</option>
            <option value="F">{t('health.sex.F')}</option>
            <option value="M">{t('health.sex.M')}</option>
            <option value="O">{t('health.sex.O')}</option>
          </NativeSelect>
        </Field>
        <div className="sm:col-span-2">
          <p className="mb-1 text-sm font-semibold text-ink">{t('health.conditions')}</p>
          <p className="mb-3 text-sm text-ink-muted">{t('health.conditionsHint')}</p>
          <ConditionsPicker value={draft.conditions} onChange={(v) => set('conditions', v)} names={names} />
        </div>
        <div className="sm:col-span-2">
          <p className="mb-1 text-sm font-semibold text-ink">{t('health.allergies')}</p>
          <p className="mb-3 text-sm text-ink-muted">{t('health.allergiesHint')}</p>
          {draft.allergies.length > 0 && (
            <div className="mb-3 flex flex-wrap gap-2">
              {draft.allergies.map((a) => (
                <Chip key={a} onRemove={() => set('allergies', draft.allergies.filter((x) => x !== a))} removeLabel={t('common.removeItem', { item: a })}>
                  {a}
                </Chip>
              ))}
            </div>
          )}
          <div className="flex gap-2">
            <Input
              value={allergy}
              maxLength={60}
              onChange={(e) => setAllergy(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addAllergy();
                }
              }}
              aria-label={t('health.allergyAdd')}
              placeholder={t('health.allergyPlaceholder')}
            />
            <Button type="button" variant="secondary" onClick={addAllergy} disabled={!allergy.trim()}>
              <Plus aria-hidden /> {t('common.add')}
            </Button>
          </div>
        </div>
      </div>
    </SettingsSection>
  );
}
