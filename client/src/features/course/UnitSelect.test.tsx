import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderUi } from '@/test/render';
import { Field } from '@/shared/ui/field';
import { DOSE_UNITS, UnitSelect, unitForForm } from './UnitSelect';

function Harness({ initial = '' }: { initial?: string }) {
  const [unit, setUnit] = useState(initial);
  return (
    <>
      <Field label="Одиниця">
        <UnitSelect value={unit} onChange={setUnit} />
      </Field>
      <output>{unit}</output>
    </>
  );
}

describe('unitForForm', () => {
  it.each([
    ['таблетки, вкриті плівковою оболонкою', 'табл.'],
    ['табл.', 'табл.'],
    ['капсули тверді', 'капс.'],
    ['Супозиторії ректальні', 'суп.'],
    ['краплі очні', 'крап.'],
  ])('%s -> %s', (form, unit) => expect(unitForForm(form)).toBe(unit));

  it('does not guess for injections: a wrong unit of insulin is dangerous', () => {
    expect(unitForForm("розчин для ін'єкцій")).toBe('');
    expect(unitForForm(null)).toBe('');
  });
});

describe('UnitSelect', () => {
  it('lists every unit whatever is selected now', async () => {
    renderUi(<Harness initial="табл." />);
    const select = screen.getByLabelText('Одиниця');
    expect(select).toHaveValue('табл.');
    for (const u of DOSE_UNITS.flatMap((g) => g.units)) expect(select.querySelector(`option[value="${u.value}"]`)).not.toBeNull();
    await userEvent.selectOptions(select, 'ОД');
    expect(screen.getByRole('status')).toHaveTextContent('ОД');
  });

  it('"other" lets the person type a unit that is not in the list', async () => {
    renderUi(<Harness initial="мл" />);
    await userEvent.selectOptions(screen.getByLabelText('Одиниця'), 'other');
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    await userEvent.type(screen.getByRole('textbox'), 'аплікація');
    expect(screen.getByRole('status')).toHaveTextContent('аплікація');
  });

  it('every stored value fits the API limit of 20 characters and is unique', () => {
    const values = DOSE_UNITS.flatMap((g) => g.units.map((u) => u.value));
    expect(new Set(values).size).toBe(values.length);
    expect(values.every((v) => v.length <= 20)).toBe(true);
  });
});
