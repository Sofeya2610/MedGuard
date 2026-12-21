import { describe, expect, it } from 'vitest';
import { maxSeverity } from './severity.js';

describe('maxSeverity (BR-04)', () => {
  it('major wins over everything', () => expect(maxSeverity(['minor', 'major', 'unknown'])).toBe('major'));
  it('minor beats unknown', () => expect(maxSeverity(['unknown', 'minor'])).toBe('minor'));
  it('unknown alone stays unknown', () => expect(maxSeverity(['unknown'])).toBe('unknown'));
  it('empty list -> none', () => expect(maxSeverity([])).toBe('none'));
  it('moderate beats minor', () => expect(maxSeverity(['minor', 'moderate'])).toBe('moderate'));
});
