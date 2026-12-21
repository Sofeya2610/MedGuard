import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { CircleCheck, CircleX, Loader2, MailOpen } from 'lucide-react';
import { useI18n } from '@/i18n';
import { http, toProblem } from '@/shared/api/http';
import { Button } from '@/shared/ui/button';
import { Field } from '@/shared/ui/field';
import { Input } from '@/shared/ui/input';
import { AuthLayout } from './AuthLayout';
import { FormAlert } from './FormAlert';
import { PasswordInput } from './PasswordInput';

function Outcome({ state, okText, failText }: { state: 'pending' | 'ok' | 'fail'; okText: string; failText: string }) {
  const { t } = useI18n();
  const Icon = state === 'pending' ? Loader2 : state === 'ok' ? CircleCheck : CircleX;
  return (
    <div role="status" aria-live="polite">
      <div className="mb-6 grid size-14 place-items-center rounded-full bg-burgundy-100 text-burgundy">
        <Icon className={state === 'pending' ? 'size-6 animate-spin' : 'size-6'} aria-hidden />
      </div>
      <p className="text-base text-ink-soft">{state === 'pending' ? t('common.loading') : state === 'ok' ? okText : failText}</p>
      {state !== 'pending' && (
        <Button asChild size="lg" className="mt-8 w-full">
          <Link to="/login">{t('auth.backToLogin')}</Link>
        </Button>
      )}
    </div>
  );
}

/** One POST per token, even under StrictMode double effects. */
function useTokenPost(url: string) {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [state, setState] = useState<'pending' | 'ok' | 'fail'>(token ? 'pending' : 'fail');
  const sent = useRef(false);
  useEffect(() => {
    if (!token || sent.current) return;
    sent.current = true;
    http.post(url, { token }).then(() => setState('ok'), () => setState('fail'));
  }, [token, url]);
  return state;
}

export function VerifyEmailPage() {
  const { t } = useI18n();
  const state = useTokenPost('/auth/verify-email');
  return (
    <AuthLayout title={t('auth.verify.title')}>
      <Outcome state={state} okText={t('auth.verify.ok')} failText={t('auth.verify.fail')} />
    </AuthLayout>
  );
}

export function VerifyChannelPage() {
  const { t } = useI18n();
  const state = useTokenPost('/channels/verify-email');
  return (
    <AuthLayout title={t('channels.verifyTitle')}>
      <Outcome state={state} okText={t('channels.verifyOk')} failText={t('auth.verify.fail')} />
    </AuthLayout>
  );
}

export function ForgotPasswordPage() {
  const { t } = useI18n();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await http.post('/auth/forgot-password', { email: email.trim() });
      setSent(true);
    } catch (err) {
      const p = toProblem(err);
      setError(p.status === 422 ? t('auth.error.email') : p.status === 429 ? t('auth.error.rateLimit') : t('error.generic'));
    } finally {
      setBusy(false);
    }
  };
  if (sent)
    return (
      <AuthLayout title={t('auth.forgot.sentTitle')}>
        <div className="mb-6 grid size-14 place-items-center rounded-full bg-burgundy-100 text-burgundy">
          <MailOpen className="size-6" aria-hidden />
        </div>
        <p className="text-base text-ink-soft">{t('auth.forgot.sentBody', { email: email.trim() })}</p>
        <Button asChild size="lg" className="mt-8 w-full">
          <Link to="/login">{t('auth.backToLogin')}</Link>
        </Button>
      </AuthLayout>
    );
  return (
    <AuthLayout
      title={t('auth.forgot.title')}
      description={t('auth.forgot.subtitle')}
      footer={
        <Link to="/login" className="font-semibold text-burgundy hover:underline">
          {t('auth.backToLogin')}
        </Link>
      }
    >
      <form onSubmit={submit} className="space-y-5" noValidate>
        {error && <FormAlert>{error}</FormAlert>}
        <Field label={t('auth.email')}>
          <Input type="email" inputMode="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
        </Field>
        <Button type="submit" size="lg" className="w-full" loading={busy} disabled={!email}>
          {t('auth.forgot.submit')}
        </Button>
      </form>
    </AuthLayout>
  );
}

export function ResetPasswordPage() {
  const { t } = useI18n();
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (pw.length < 10) errs.pw = t('auth.error.passwordShort');
    if (pw !== pw2) errs.pw2 = t('auth.error.passwordMismatch');
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    setFormError(null);
    try {
      await http.post('/auth/reset-password', { token, password: pw });
      setDone(true);
    } catch (err) {
      const p = toProblem(err);
      setFormError(p.code === 'invalid_token' || p.status === 400 ? t('auth.reset.invalid') : t('error.generic'));
    } finally {
      setBusy(false);
    }
  };
  if (done)
    return (
      <AuthLayout title={t('auth.reset.doneTitle')}>
        <Outcome state="ok" okText={t('auth.reset.doneBody')} failText="" />
      </AuthLayout>
    );
  return (
    <AuthLayout title={t('auth.reset.title')} description={t('auth.reset.subtitle')}>
      {!token ? (
        <FormAlert>{t('auth.reset.invalid')}</FormAlert>
      ) : (
        <form onSubmit={submit} className="space-y-5" noValidate>
          {formError && (
            <FormAlert>
              {formError}{' '}
              <Link to="/forgot-password" className="font-semibold text-burgundy underline">
                {t('auth.reset.again')}
              </Link>
            </FormAlert>
          )}
          <Field label={t('auth.newPassword')} error={errors.pw} hint={t('auth.passwordHint')}>
            <PasswordInput autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
          </Field>
          <Field label={t('auth.repeatPassword')} error={errors.pw2}>
            <PasswordInput autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
          </Field>
          <Button type="submit" size="lg" className="w-full" loading={busy}>
            {t('auth.reset.submit')}
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
