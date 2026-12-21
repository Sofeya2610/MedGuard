import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { GitMerge, Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import { useI18n } from '@/i18n';
import { http, toProblem } from '@/shared/api/http';
import { useUnmapped } from '@/shared/api/queries';
import type { UnmappedDrug } from '@/shared/api/types';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Dialog, DialogContent } from '@/shared/ui/dialog';
import { Input } from '@/shared/ui/input';
import { PageHeader } from '@/shared/ui/page-header';
import { Spinner } from '@/shared/ui/spinner';
import { EmptyState, ErrorState } from '@/shared/ui/states';

function MapDialog({ drug, onClose }: { drug: UnmappedDrug | null; onClose: (saved: boolean) => void }) {
  const { t } = useI18n();
  const [items, setItems] = useState<string[]>([]);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const add = () => {
    const v = value.trim();
    if (v && !items.includes(v)) setItems([...items, v]);
    setValue('');
  };
  const save = async () => {
    if (!drug || !items.length) return;
    setBusy(true);
    setError(null);
    try {
      await http.put('/admin/drug-mapping', { drugId: drug.id, substances: items });
      toast.success(t('admin.mapping.saved', { drug: drug.tradeName }));
      setItems([]);
      onClose(true);
    } catch (e) {
      setError(toProblem(e).detail ?? t('error.generic'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={!!drug} onOpenChange={(o) => !o && onClose(false)}>
      {drug && (
        <DialogContent title={t('admin.mapping.dialogTitle', { drug: drug.tradeName })} description={t('admin.mapping.dialogHint')}>
          <div className="space-y-4">
            {items.length > 0 && (
              <ul className="flex flex-wrap gap-2">
                {items.map((s) => (
                  <li key={s} className="inline-flex h-9 items-center gap-1 rounded-sm bg-burgundy-50 pl-3 pr-1 text-sm font-semibold ring-1 ring-rose">
                    {s}
                    <button type="button" className="grid size-7 place-items-center rounded-xs text-ink-muted hover:text-burgundy" onClick={() => setItems(items.filter((x) => x !== s))}>
                      <X className="size-3.5" aria-hidden />
                      <span className="sr-only">{t('common.removeItem', { item: s })}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex gap-2">
              <Input
                value={value}
                onChange={(e) => setValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    add();
                  }
                }}
                placeholder={t('admin.mapping.placeholder')}
                aria-label={t('admin.mapping.substance')}
              />
              <Button type="button" variant="secondary" onClick={add} disabled={!value.trim()}>
                <Plus aria-hidden /> {t('common.add')}
              </Button>
            </div>
            {error && <p role="alert" className="text-sm font-medium text-burgundy">{error}</p>}
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="ghost" onClick={() => onClose(false)}>
                {t('common.cancel')}
              </Button>
              <Button loading={busy} disabled={!items.length} onClick={save}>
                {t('common.save')}
              </Button>
            </div>
          </div>
        </DialogContent>
      )}
    </Dialog>
  );
}

export function AdminMappingPage() {
  const { t } = useI18n();
  const [page, setPage] = useState(1);
  const q = useUnmapped(page);
  const qc = useQueryClient();
  const [target, setTarget] = useState<UnmappedDrug | null>(null);
  return (
    <>
      <PageHeader title={t('admin.mapping.title')} description={t('admin.mapping.subtitle')} />
      <Card className="overflow-hidden">
        {q.isLoading ? (
          <Spinner />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : !q.data?.items.length ? (
          <EmptyState icon={GitMerge} title={t('admin.mapping.empty')} description={t('admin.mapping.emptyHint')} />
        ) : (
          <>
            <p className="border-b border-line px-5 py-3 text-sm text-ink-muted sm:px-6">{t('admin.mapping.count', { n: q.data.total })}</p>
            <ul className="divide-y divide-line">
              {q.data.items.map((d) => (
                <li key={d.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:px-6">
                  <div className="min-w-0 flex-1">
                    <p className="text-[15px] font-bold text-ink">{d.tradeName}</p>
                    <p className="text-sm text-ink-muted">{[d.inn, d.form, d.strength, d.source].filter(Boolean).join(', ')}</p>
                  </div>
                  <Button variant="soft" size="sm" onClick={() => setTarget(d)}>
                    <GitMerge aria-hidden /> {t('admin.mapping.map')}
                  </Button>
                </li>
              ))}
            </ul>
            {q.data.total > q.data.limit && (
              <div className="flex justify-center gap-3 border-t border-line p-3">
                <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                  {t('common.prev')}
                </Button>
                <Button size="sm" variant="ghost" disabled={page * q.data.limit >= q.data.total} onClick={() => setPage((p) => p + 1)}>
                  {t('common.next')}
                </Button>
              </div>
            )}
          </>
        )}
      </Card>
      <MapDialog
        drug={target}
        onClose={(saved) => {
          setTarget(null);
          if (saved) void qc.invalidateQueries({ queryKey: ['admin'] });
        }}
      />
    </>
  );
}
