import { describe, expect, it } from 'vitest';
import { parseInn } from './inn.js';

describe('parseInn (names taken from the State Register)', () => {
  it.each([
    ['Warfarin', ['warfarin'], true],
    ['Valsartan, amlodipine and hydrochlorothiazide', ['valsartan', 'amlodipine', 'hydrochlorothiazide'], true],
    ['Thiamine (vit B1)', ['thiamine'], true],
    ['Rifampicin, ethambutol, isoniazid*', ['rifampicin', 'ethambutol', 'isoniazid'], true],
    ['Von Willebrand factor and coagulation factor VIII in combination', ['von willebrand factor', 'coagulation factor viii'], true],
  ])('%s', (inn, substances, complete) => expect(parseInn(inn)).toEqual({ substances, complete }));

  it.each([
    ['Valsartan and diuretics', ['valsartan']],
    ['Paracetamol, combinations excl. psycholeptics', ['paracetamol']],
    ['Levodopa, decarboxylase inhibitor and COMT inhibitor', ['levodopa']],
    ['Comb drug', []],
    ['Mono', []],
    ['Multivitamins and other minerals, incl. combinations', []],
    ['Influenza, inactivated, split virus or surface antigen', []],
    ['', []],
  ])('BR-04: "%s" is never reported as completely known', (inn, substances) => expect(parseInn(inn)).toEqual({ substances, complete: false }));

  it('a single-substance medicine is not split on commas', () => {
    expect(parseInn('Fibrinogen, human', true)).toEqual({ substances: ['fibrinogen human'], complete: true });
    expect(parseInn('Mono', true)).toEqual({ substances: [], complete: false });
  });
});
