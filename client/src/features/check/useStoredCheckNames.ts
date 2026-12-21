import { useMemo } from 'react';
import { usePrescriptions } from '@/shared/api/queries';

/** Drug id → trade name, from every prescription of the patient (any status). */
export function useDrugNames() {
  const all = usePrescriptions();
  return useMemo(() => {
    const m = new Map<number, string>();
    all.data?.items.forEach((p) => m.set(p.drugId, p.drugName));
    return (id?: number) => (id ? m.get(id) : undefined);
  }, [all.data]);
}
