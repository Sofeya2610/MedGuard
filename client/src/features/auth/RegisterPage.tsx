import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { HeartHandshake, MailCheck, UserRound } from 'lucide-react';
import { RegisterBody } from '@medguard/shared';
import { useI18n } from '@/i18n';
import { http, toProblem } from '@/shared/api/http';
import { browserTimeZone } from '@/shared/lib/dates';
import { cn } from '@/shared/lib/cn';
import { Button } from '@/shared/ui/button';
import { Checkbox } from '@/shared/ui/controls';
import { Field } from '@/shared/ui/field';
import { Input } from '@/shared/ui/input';
import { AuthLayout } from './AuthLayout';
import { FormAlert } from './FormAlert';
import { PasswordInput } from './PasswordInput';

type Role = 'patient' | 'caregiver';

function strength(pw: string): 0 | 1 | 2 | 3 {
  if (pw.length < 10) return 0;
  let s = 1;
  if (/[A-ZА-ЯІЇЄҐ]/.test(pw) && /[a-zа-яіїєґ]/.test(pw)) s++;
  if (/\d/.test(pw) && /[^\p{L}\d]/u.test(pw)) s++;
  return s as 1 | 2 | 3;
}

export function RegisterPage() {
  const { t, locale } = useI18n();
  const [form, setForm] = useState({ fullName: '', email: '', password: '', role: 'patient' as Role });
  const [terms, setTerms] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [doneEmail, setDoneEmail] = useState<string | null>(null);
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const body = { ...form, timezone: browserTimeZone(), locale };
    const parsed = RegisterBody.safeParse(body);
    const errs: Record<string, string> = {};
    if (!parsed.success) {
      for (const i of parsed.error.issues) {
        const k = String(i.path[0]);
        if (k === 'timezone') continue;
        errs[k] ??= k === 'password' ? t('auth.error.passwordShort') : k === 'email' ? t('auth.error.email') : t('auth.error.required');
      }
    }
    if (!terms) errs.terms = t('auth.error.terms');
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      const payload = parsed.success ? parsed.data : { ...body, timezone: undefined };
      await http.post('/auth/register', payload);
      setDoneEmail(form.email.trim().toLowerCase());
    } catch (err) {
      const p = toProblem(err);
      if (p.code === 'email_taken') setErrors({ email: t('auth.error.emailTaken') });
      else setFormError(p.status === 429 ? t('auth.error.rateLimit') : t('error.generic'));
    } finally {
      setBusy(false);
    }
  };

  if (doneEmail)
    return (
      <AuthLayout title={t('auth.register.doneTitle')}>
        <div className="mb-6 grid size-14 place-items-center rounded-full bg-burgundy-100 text-burgundy">
          <MailCheck className="size-6" aria-hidden />
        </div>
        <p className="text-base text-ink-soft">{t('auth.register.doneBody', { email: doneEmail })}</p>
        <Button asChild size="lg" className="mt-8 w-full">
          <Link to="/login">{t('auth.backToLogin')}</Link>
        </Button>
      </AuthLayout>
    );

  const s = strength(form.password);
  const roles: { value: Role; icon: typeof UserRound; title: string; text: string }[] = [
    { value: 'patient', icon: UserRound, title: t('auth.role.patient'), text: t('auth.role.patientHint') },
    { value: 'caregiver', icon: HeartHandshake, title: t('auth.role.caregiver'), text: t('auth.role.caregiverHint') },
  ];

  return (
    <AuthLayout
      title={t('auth.register.title')}
      description={t('auth.register.subtitle')}
      footer={
        <>
          {t('auth.register.haveAccount')}{' '}
          <Link to="/login" className="font-semibold text-burgundy hover:underline">
            {t('auth.login.submit')}
          </Link>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-5" noValidate>
        {formError && <FormAlert>{formError}</FormAlert>}
        <fieldset>
          <legend className="mb-2 text-sm font-semibold text-ink">{t('auth.role.legend')}</legend>
          <div role="radiogroup" className="grid gap-2.5 sm:grid-cols-2">
            {roles.map((r) => {
              const active = form.role === r.value;
              return (
                <button
                  key={r.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => set('role', r.value)}
                  className={cn(
                    'flex items-start gap-3 rounded-md p-3.5 text-left transition-[box-shadow,background-color] duration-150',
                    active ? 'bg-burgundy-50 shadow-[0_0_0_1.5px_var(--color-burgundy)]' : 'bg-surface shadow-[0_0_0_1px_var(--color-line-strong)] hover:shadow-[0_0_0_1px_var(--color-rose)]',
                  )}
                >
                  <r.icon className={cn('mt-0.5 size-5 shrink-0', active ? 'text-burgundy' : 'text-ink-muted')} aria-hidden />
                  <span>
                    <span className="block text-[15px] font-bold text-ink">{r.title}</span>
                    <span className="mt-0.5 block text-sm leading-snug text-ink-muted">{r.text}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </fieldset>
        <Field label={t('auth.fullName')} error={errors.fullName}>
          <Input autoComplete="name" value={form.fullName} onChange={(e) => set('fullName', e.target.value)} maxLength={120} />
        </Field>
        <Field label={t('auth.email')} error={errors.email}>
          <Input type="email" inputMode="email" autoComplete="email" value={form.email} onChange={(e) => set('email', e.target.value)} />
        </Field>
        <Field label={t('auth.password')} error={errors.password} hint={t('auth.passwordHint')}>
          <PasswordInput autoComplete="new-password" value={form.password} onChange={(e) => set('password', e.target.value)} maxLength={128} />
        </Field>
        {form.password && (
          <div className="-mt-2 flex items-center gap-3" aria-live="polite">
            <div className="flex flex-1 gap-1" aria-hidden>
              {[1, 2, 3].map((i) => (
                <span key={i} className={cn('h-1 flex-1 rounded-full', s >= i ? 'bg-burgundy' : 'bg-line-strong')} />
              ))}
            </div>
            <span className="text-[13px] font-semibold text-ink-muted">{t(`auth.strength.${s}`)}</span>
          </div>
        )}
        <div>
          <label className="flex cursor-pointer items-start gap-3">
            <Checkbox checked={terms} onCheckedChange={(v) => setTerms(v === true)} className="mt-0.5" aria-invalid={!!errors.terms} aria-describedby={errors.terms ? 'terms-err' : undefined} />
            <span className="text-[15px] text-ink-soft">
              {t('auth.terms.before')}{' '}
              <Link to="/privacy" target="_blank" className="font-semibold text-burgundy underline-offset-2 hover:underline">
                {t('auth.terms.link')}
              </Link>
              {t('auth.terms.after')}
            </span>
          </label>
          {errors.terms && (
            <p id="terms-err" role="alert" className="mt-1.5 text-sm font-medium text-burgundy">
              {errors.terms}
            </p>
          )}
        </div>
        <Button type="submit" size="lg" className="w-full" loading={busy}>
          {t('auth.register.submit')}
        </Button>
      </form>
    </AuthLayout>
  );
}
