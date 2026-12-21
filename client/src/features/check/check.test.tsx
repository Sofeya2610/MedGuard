import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import type { CheckResult } from '@medguard/shared';
import { renderUi } from '@/test/render';
import { SeverityBadge } from './SeverityBadge';
import { CompatibilityPanel, majorFingerprints } from './CompatibilityPanel';

const base: CheckResult = { maxSeverity: 'none', findings: [], dataVersion: 'ddinter@2026-12-19#4', disclaimer: 'DISCLAIMER-TEXT', unverifiedDrugs: [] };

describe('SeverityBadge', () => {
  it('renders a distinct text for every level (never colour alone)', () => {
    const levels = ['major', 'moderate', 'minor', 'unknown', 'none'] as const;
    const texts = levels.map((l) => {
      const { unmount } = renderUi(<SeverityBadge level={l} />);
      const el = screen.getByRole('status');
      const txt = el.textContent;
      expect(el.querySelector('svg')).not.toBeNull();
      unmount();
      return txt;
    });
    expect(new Set(texts).size).toBe(levels.length);
  });
});

describe('CompatibilityPanel (BR-01, BR-04)', () => {
  it('with no findings never says “safe” and still shows disclaimer, dataset and date', () => {
    renderUi(<CompatibilityPanel result={base} drugName={() => undefined} />);
    expect(screen.getByText(/не охоплює всі можливі взаємодії/)).toBeInTheDocument();
    expect(screen.getByText('DISCLAIMER-TEXT')).toBeInTheDocument();
    expect(screen.getByText('ddinter')).toBeInTheDocument();
    expect(screen.getByText(/2026/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/безпечн[оа]\b(?! не)/i);
  });

  it('shows unverified medicines by name', () => {
    renderUi(<CompatibilityPanel result={{ ...base, maxSeverity: 'unknown', unverifiedDrugs: [7] }} drugName={(id) => (id === 7 ? 'Тестпрепарат' : undefined)} />);
    expect(screen.getByText(/Тестпрепарат/)).toBeInTheDocument();
  });

  it('offers an acknowledge checkbox for major findings in preview mode (BR-02)', () => {
    const result: CheckResult = {
      ...base,
      maxSeverity: 'major',
      findings: [{ kind: 'drug_drug', severity: 'major', drugA: 1, drugB: 2, message: 'm', source: 's', fingerprint: 'fp-major-1' }],
    };
    renderUi(<CompatibilityPanel result={result} drugName={(id) => `D${id}`} acknowledged={new Set()} onToggleAck={() => {}} />);
    const article = screen.getByRole('article');
    expect(within(article).getByRole('checkbox')).toBeInTheDocument();
    expect(majorFingerprints(result)).toEqual(['fp-major-1']);
  });
});
