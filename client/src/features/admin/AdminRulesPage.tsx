import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Plus, Scale, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useI18n } from '@/i18n';
import { http, toProblem, fieldErrors } from '@/shared/api/http';
import { useRules } from '@/shared/api/queries';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { Dialog, DialogContent } from '@/shared/ui/dialog';
import { Field } from '@/shared/ui/field';
import { Input, NativeSelect, Textarea } from '@/shared/ui/input';
import { PageHeader } from '@/shared/ui/page-header';
import { Spinner } from '@/shared/ui/spinner';
import { EmptyState, ErrorState } from '@/shared/ui/states';
import { Segmented } from '@/shared/ui/segmented';
import { SeverityBadge } from '@/features/check/SeverityBadge';

type Kind = 'interaction' | 'contraindication';

function AddRuleDialog({ onAdded }: { onAdded: () => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<Kind>('interaction');
  const [f, setF] = useState({ substanceA: '', substanceB: '', conditionCode: '', severity: 'moderate', mechanism: '', recommendation: '', note: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    try {
      const body =
        kind === 'interaction'
          ? { kind, substanceA: f.substanceA.trim(), substanceB: f.substanceB.trim(), severity: f.severity, mechanism: f.mechanism.trim() || undefined, recommendation: f.recommendation.trim() || undefined }
          : { kind, substanceA: f.substanceA.trim(), conditionCode: f.conditionCode.trim().toUpperCase(), severity: f.severity, note: f.note.trim() || undefined };
      await http.post('/admin/rules', body);
      toast.success(t('admin.rules.added'));
      setOpen(false);
      onAdded();
    } catch (err) {
      const p = toProblem(err);
      const fe = fieldErrors(p);
      setErrors(Object.keys(fe).length ? fe : { form: p.detail ?? t('error.generic') });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button onClick={() => setOpen(true)}>
        <Plus aria-hidden /> {t('admin.rules.add')}
      </Button>
      <DialogContent title={t('admin.rules.add')} description={t('admin.rules.addHint')}>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <Segmented
            label={t('admin.rules.kind')}
            value={kind}
            onChange={setKind}
            options={[
              { value: 'interaction', label: t('admin.rules.kind.interaction') },
              { value: 'contraindication', label: t('admin.rules.kind.contraindication') },
            ]}
          />
          <Field label={t('admin.rules.substanceA')} error={errors.substanceA ?? errors.substance}>
            <Input value={f.substanceA} onChange={(e) => set('substanceA', e.target.value)} placeholder="warfarin" />
          </Field>
          {kind === 'interaction' ? (
            <Field label={t('admin.rules.substanceB')} error={errors.substanceB}>
              <Input value={f.substanceB} onChange={(e) => set('substanceB', e.target.value)} placeholder="acetylsalicylic acid" />
            </Field>
          ) : (
            <Field label={t('admin.rules.condition')} hint={t('admin.rules.conditionHint')} error={errors.conditionCode}>
              <Input value={f.conditionCode} onChange={(e) => set('conditionCode', e.target.value)} placeholder="K25" maxLength={10} />
            </Field>
          )}
          <Field label={t('admin.rules.severity')}>
            <NativeSelect value={f.severity} onChange={(e) => set('severity', e.target.value)}>
              {(['major', 'moderate', 'minor', 'unknown'] as const).map((s) => (
                <option key={s} value={s}>
                  {t(`severity.${s}`)}
                </option>
              ))}
            </NativeSelect>
          </Field>
          {kind === 'interaction' ? (
            <>
              <Field label={t('finding.mechanism')}>
                <Textarea value={f.mechanism} maxLength={1000} onChange={(e) => set('mechanism', e.target.value)} />
              </Field>
              <Field label={t('finding.recommendation')} hint={t('admin.rules.recHint')}>
                <Textarea value={f.recommendation} maxLength={1000} onChange={(e) => set('recommendation', e.target.value)} />
              </Field>
            </>
          ) : (
            <Field label={t('admin.rules.note')}>
              <Textarea value={f.note} maxLength={1000} onChange={(e) => set('note', e.target.value)} />
            </Field>
          )}
          {errors.form && <p role="alert" className="text-sm font-medium text-burgundy">{errors.form}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" loading={busy} disabled={!f.substanceA.trim()}>
              {t('common.save')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function AdminRulesPage() {
  const { t } = useI18n();
  const rules = useRules();
  const qc = useQueryClient();
  const refresh = () => void qc.invalidateQueries({ queryKey: ['admin', 'rules'] });
  return (
    <>
      <PageHeader title={t('admin.rules.title')} description={t('admin.rules.subtitle')} actions={<AddRuleDialog onAdded={refresh} />} />
      <Card className="overflow-hidden">
        {rules.isLoading ? (
          <Spinner />
        ) : rules.isError ? (
          <ErrorState error={rules.error} onRetry={() => rules.refetch()} />
        ) : !rules.data?.length ? (
          <EmptyState icon={Scale} title={t('admin.rules.empty')} description={t('admin.rules.emptyHint')} />
        ) : (
          <ul className="divide-y divide-line">
            {rules.data.map((r) => (
              <li key={r.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-start sm:px-6">
                <div className="sm:w-36">
                  <SeverityBadge level={r.severity} size="sm" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[15px] font-bold text-ink">
                    {r.substanceA} {r.kind === 'interaction' ? `+ ${r.substanceB}` : `/ ICD-10 ${r.conditionCode}`}
                  </p>
                  <p className="text-sm text-ink-muted">{t(`admin.rules.kind.${r.kind}`)}</p>
                  {(r.mechanism || r.recommendation || r.note) && (
                    <p className="mt-1.5 text-sm text-ink-soft">{[r.mechanism, r.recommendation, r.note].filter(Boolean).join(' ')}</p>
                  )}
                </div>
                <ConfirmDialog
                  trigger={
                    <Button variant="ghost" size="icon">
                      <Trash2 aria-hidden />
                      <span className="sr-only">{t('admin.rules.delete')}</span>
                    </Button>
                  }
                  title={t('admin.rules.deleteTitle')}
                  description={t('admin.rules.deleteBody')}
                  confirmLabel={t('admin.rules.delete')}
                  tone="danger"
                  onConfirm={async () => {
                    await http.delete(`/admin/rules/${r.id}`);
                    refresh();
                  }}
                />
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
