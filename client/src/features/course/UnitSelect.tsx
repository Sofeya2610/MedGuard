import { useState } from 'react';
import { useI18n, type MessageKey } from '@/i18n';
import { Input, NativeSelect } from '@/shared/ui/input';

type Unit = { value: string; name: MessageKey };

/** `value` is stored with the course and shown in reminders and reports, so it does not depend on the interface language. */
export const DOSE_UNITS: { group: MessageKey; units: Unit[] }[] = [
  {
    group: 'unit.group.piece',
    units: [
      { value: 'табл.', name: 'unit.tablet' },
      { value: 'капс.', name: 'unit.capsule' },
      { value: 'драже', name: 'unit.dragee' },
      { value: 'шт.', name: 'unit.piece' },
      { value: 'пак.', name: 'unit.sachet' },
      { value: 'суп.', name: 'unit.suppository' },
      { value: 'пластир', name: 'unit.patch' },
    ],
  },
  {
    group: 'unit.group.liquid',
    units: [
      { value: 'мл', name: 'unit.ml' },
      { value: 'крап.', name: 'unit.drop' },
      { value: 'мірна ложка', name: 'unit.spoon' },
      { value: 'амп.', name: 'unit.ampoule' },
      { value: 'фл.', name: 'unit.vial' },
    ],
  },
  {
    group: 'unit.group.spray',
    units: [
      { value: 'вдих', name: 'unit.puff' },
      { value: 'впорск.', name: 'unit.spray' },
      { value: 'доза', name: 'unit.dose' },
    ],
  },
  {
    group: 'unit.group.amount',
    units: [
      { value: 'ОД', name: 'unit.insulin' },
      { value: 'МО', name: 'unit.iu' },
      { value: 'мкг', name: 'unit.mcg' },
      { value: 'мг', name: 'unit.mg' },
      { value: 'г', name: 'unit.g' },
    ],
  },
];

const KNOWN = new Set(DOSE_UNITS.flatMap((g) => g.units.map((u) => u.value)));

const BY_FORM: [RegExp, string][] = [
  [/^табл/i, 'табл.'],
  [/^капс/i, 'капс.'],
  [/^драже/i, 'драже'],
  [/^супоз/i, 'суп.'],
  [/^пластир/i, 'пластир'],
  [/^краплі/i, 'крап.'],
];

/** Unit suggested by the dosage form; '' when the form does not tell it (injections, powders…), so the person chooses. */
export function unitForForm(form: string | null | undefined): string {
  return BY_FORM.find(([re]) => re.test((form ?? '').trim()))?.[1] ?? '';
}

const OTHER = 'other';

type Props = { value: string; onChange: (unit: string) => void; id?: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean };

export function UnitSelect({ value, onChange, ...field }: Props) {
  const { t } = useI18n();
  const [custom, setCustom] = useState(() => value !== '' && !KNOWN.has(value));
  return (
    <div className="space-y-2">
      <NativeSelect
        {...field}
        value={custom ? OTHER : value}
        onChange={(e) => {
          const other = e.target.value === OTHER;
          setCustom(other);
          onChange(other ? '' : e.target.value);
        }}
      >
        <option value="" disabled>
          {t('unit.choose')}
        </option>
        {DOSE_UNITS.map((g) => (
          <optgroup key={g.group} label={t(g.group)}>
            {g.units.map((u) => (
              <option key={u.value} value={u.value}>
                {t(u.name) === u.value ? u.value : `${u.value} (${t(u.name)})`}
              </option>
            ))}
          </optgroup>
        ))}
        <option value={OTHER}>{t('unit.other')}</option>
      </NativeSelect>
      {custom && <Input autoFocus value={value} maxLength={20} onChange={(e) => onChange(e.target.value)} aria-label={t('unit.otherLabel')} placeholder={t('unit.otherLabel')} />}
    </div>
  );
}
