import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CircleCheck, CircleX, Database, FileUp, Loader2, Play } from 'lucide-react';
import { toast } from 'sonner';
import { useI18n, type MessageKey } from '@/i18n';
import { useAuth } from '@/features/auth/AuthProvider';
import { http, toProblem } from '@/shared/api/http';
import { useSyncRuns } from '@/shared/api/queries';
import type { SyncRun } from '@/shared/api/types';
import { formatDateTime } from '@/shared/lib/dates';
import { cn } from '@/shared/lib/cn';
import { decodeCsvFile } from '@/shared/lib/csv';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Checkbox } from '@/shared/ui/controls';
import { Field } from '@/shared/ui/field';
import { Input } from '@/shared/ui/input';
import { PageHeader } from '@/shared/ui/page-header';
import { Spinner } from '@/shared/ui/spinner';
import { EmptyState, ErrorState } from '@/shared/ui/states';

type Source = 'drlz' | 'ddinter' | 'rxnorm-map';

function RunStatus({ status }: { status: SyncRun['status'] }) {
  const { t } = useI18n();
  if (status === 'success')
    return (
      <Badge tone="ok">
        <CircleCheck aria-hidden /> {t('admin.run.success')}
      </Badge>
    );
  if (status === 'failed')
    return (
      <Badge tone="brand">
        <CircleX aria-hidden /> {t('admin.run.failed')}
      </Badge>
    );
  return (
    <Badge tone="caution">
      <Loader2 className="animate-spin" aria-hidden /> {t('admin.run.running')}
    </Badge>
  );
}

function SourceCard({ source, onRan }: { source: Source; onRan: () => void }) {
  const { t } = useI18n();
  const [path, setPath] = useState('');
  const [url, setUrl] = useState('');
  const [encoding, setEncoding] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [download, setDownload] = useState(false);
  const [createMissing, setCreateMissing] = useState(false);
  const [replaceDemo, setReplaceDemo] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, unknown> = {};
      if (source === 'drlz') {
        if (file) body.text = await decodeCsvFile(file, encoding.trim() || undefined);
        else if (url.trim()) body.url = url.trim();
        else if (path.trim()) body.path = path.trim();
        if (encoding.trim()) body.encoding = encoding.trim();
      }
      if (source === 'ddinter') {
        if (download) body.download = true;
        else if (path.trim()) body.path = path.trim();
        if (createMissing) body.createMissing = true;
      }
      if (source !== 'rxnorm-map' && replaceDemo) body.replaceDemo = true;
      const { data } = await http.post<SyncRun>(`/admin/sync/${source}`, body, { timeout: 10 * 60_000 });
      if (data.status === 'success') toast.success(t('admin.sync.ok', { added: data.rowsAdded, updated: data.rowsUpdated }));
      else setError(data.error ?? t('error.generic'));
      onRan();
    } catch (e) {
      const p = toProblem(e);
      setError(p.code === 'sync_running' ? t('admin.sync.running') : (p.errors?.[0]?.message ?? p.detail ?? t('error.generic')));
      onRan();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="flex flex-col p-5 sm:p-6">
      <div className="flex items-start gap-3.5">
        <span className="grid size-10 shrink-0 place-items-center rounded-md bg-burgundy-100 text-burgundy">
          <Database className="size-[18px]" aria-hidden />
        </span>
        <div>
          <h2 className="text-[17px] font-bold text-ink">{t(`admin.source.${source}` as MessageKey)}</h2>
          <p className="mt-1 text-sm text-ink-muted">{t(`admin.source.${source}.hint` as MessageKey)}</p>
        </div>
      </div>
      <div className="mt-5 flex-1 space-y-4">
        {source === 'drlz' && (
          <>
            <div>
              <span className="mb-1.5 block text-sm font-semibold text-ink">{t('admin.sync.file')}</span>
              <label className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md bg-ivory/60 px-3.5 py-2.5 text-[15px] text-ink-soft ring-1 ring-dashed ring-line-strong hover:ring-burgundy">
                <FileUp className="size-[18px] text-burgundy" aria-hidden />
                <span className="truncate">{file ? file.name : t('admin.sync.chooseCsv')}</span>
                <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              </label>
            </div>
            <Field label={t('admin.sync.url')} hint={t('admin.sync.urlHint')}>
              <Input type="url" value={url} onChange={(e) => setUrl(e.target.value)} disabled={!!file} placeholder="https://" />
            </Field>
            <Field label={t('admin.sync.encoding')} hint={t('admin.sync.encodingHint')}>
              <Input value={encoding} onChange={(e) => setEncoding(e.target.value)} placeholder="windows-1251" />
            </Field>
          </>
        )}
        {source === 'ddinter' && (
          <>
            <label className="flex cursor-pointer items-start gap-3">
              <Checkbox checked={download} onCheckedChange={(v) => setDownload(v === true)} className="mt-0.5" />
              <span className="text-[15px] text-ink">{t('admin.sync.download')}</span>
            </label>
            <Field label={t('admin.sync.path')} hint={t('admin.sync.pathHint')}>
              <Input value={path} onChange={(e) => setPath(e.target.value)} disabled={download} placeholder="./data/ddinter" />
            </Field>
            <label className="flex cursor-pointer items-start gap-3">
              <Checkbox checked={createMissing} onCheckedChange={(v) => setCreateMissing(v === true)} className="mt-0.5" />
              <span className="text-[15px] text-ink">{t('admin.sync.createMissing')}</span>
            </label>
          </>
        )}
        {source !== 'rxnorm-map' && (
          <label className="flex cursor-pointer items-start gap-3">
            <Checkbox checked={replaceDemo} onCheckedChange={(v) => setReplaceDemo(v === true)} className="mt-0.5" />
            <span className="text-[15px] text-ink">{t(`admin.sync.replaceDemo.${source}` as MessageKey)}</span>
          </label>
        )}
        {source === 'rxnorm-map' && <p className="text-[15px] text-ink-soft">{t('admin.sync.rxnormBody')}</p>}
        {error && (
          <p role="alert" className="rounded-md bg-burgundy-50 p-3 text-sm text-ink ring-1 ring-rose">
            {error}
          </p>
        )}
      </div>
      <Button className="mt-5" onClick={run} loading={busy}>
        <Play aria-hidden /> {t('admin.sync.run')}
      </Button>
    </Card>
  );
}

export function AdminSyncPage() {
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const [page, setPage] = useState(1);
  const runs = useSyncRuns(page);
  const qc = useQueryClient();
  const tz = user?.timezone ?? 'Europe/Kyiv';
  return (
    <>
      <PageHeader title={t('admin.sync.title')} description={t('admin.sync.subtitle')} />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        {(['drlz', 'ddinter', 'rxnorm-map'] as const).map((s) => (
          <SourceCard key={s} source={s} onRan={() => void qc.invalidateQueries({ queryKey: ['admin'] })} />
        ))}
      </div>

      <Card className="mt-8 overflow-hidden">
        <h2 className="px-5 pb-3 pt-5 text-[17px] font-bold text-ink sm:px-6">{t('admin.sync.history')}</h2>
        {runs.isLoading ? (
          <Spinner />
        ) : runs.isError ? (
          <ErrorState error={runs.error} onRetry={() => runs.refetch()} />
        ) : !runs.data?.items.length ? (
          <EmptyState icon={Database} title={t('admin.sync.noRuns')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-[15px]">
              <thead className="border-y border-line bg-ivory/60 text-[13px] text-ink-muted">
                <tr>
                  {(['admin.col.source', 'admin.col.started', 'admin.col.status', 'admin.col.added', 'admin.col.updated', 'admin.col.skipped', 'admin.col.note'] as const).map((k) => (
                    <th key={k} scope="col" className="px-5 py-3 font-semibold first:pl-6">
                      {t(k)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {runs.data.items.map((r) => (
                  <tr key={r.id} className="align-top">
                    <td className="px-5 py-3.5 pl-6 font-bold text-ink">{r.source}</td>
                    <td className="tabular whitespace-nowrap px-5 py-3.5 text-ink-soft">{formatDateTime(r.startedAt, tz, locale)}</td>
                    <td className="px-5 py-3.5">
                      <RunStatus status={r.status} />
                    </td>
                    <td className="tabular px-5 py-3.5">{r.rowsAdded}</td>
                    <td className="tabular px-5 py-3.5">{r.rowsUpdated}</td>
                    <td className="tabular px-5 py-3.5">{r.rowsSkipped}</td>
                    <td className={cn('max-w-xs px-5 py-3.5 text-sm', r.error ? 'text-burgundy' : 'text-ink-muted')}>
                      {r.error ?? (typeof r.stats?.dataVersion === 'string' ? `data_version ${r.stats.dataVersion}` : '—')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {runs.data && runs.data.total > runs.data.limit && (
          <div className="flex justify-center gap-3 border-t border-line p-3">
            <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
              {t('common.prev')}
            </Button>
            <Button size="sm" variant="ghost" disabled={page * runs.data.limit >= runs.data.total} onClick={() => setPage((p) => p + 1)}>
              {t('common.next')}
            </Button>
          </div>
        )}
      </Card>
    </>
  );
}
