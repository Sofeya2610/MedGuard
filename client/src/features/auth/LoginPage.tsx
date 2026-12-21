import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useI18n } from '@/i18n';
import { toProblem } from '@/shared/api/http';
import { Button } from '@/shared/ui/button';
import { Field } from '@/shared/ui/field';
import { Input } from '@/shared/ui/input';
import { AuthLayout } from './AuthLayout';
import { FormAlert } from './FormAlert';
import { PasswordInput } from './PasswordInput';
import { homeFor, useAuth } from './AuthProvider';

export function LoginPage() {
  const { t } = useI18n();
  const { login } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const u = await login(email.trim(), password);
      const from = (loc.state as { from?: string } | null)?.from;
      nav(from && from !== '/login' ? from : homeFor(u.role), { replace: true });
    } catch (err) {
      const p = toProblem(err);
      setError(
        p.code === 'invalid_credentials'
          ? t('auth.error.credentials')
          : p.code === 'email_not_verified'
            ? t('auth.error.notVerified')
            : p.status === 429
              ? t('auth.error.rateLimit')
              : p.status === 0
                ? t('error.network')
                : t('error.generic'),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout
      title={t('auth.login.title')}
      description={t('auth.login.subtitle')}
      footer={
        <>
          {t('auth.login.noAccount')}{' '}
          <Link to="/register" className="font-semibold text-burgundy hover:underline">
            {t('auth.login.register')}
          </Link>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-5" noValidate>
        {error && <FormAlert>{error}</FormAlert>}
        <Field label={t('auth.email')}>
          <Input type="email" autoComplete="email" inputMode="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
        </Field>
        <Field
          label={t('auth.password')}
          action={
            <Link to="/forgot-password" className="text-sm font-semibold text-burgundy hover:underline">
              {t('auth.login.forgot')}
            </Link>
          }
        >
          <PasswordInput autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Button type="submit" size="lg" className="w-full" loading={busy} disabled={!email || !password}>
          {t('auth.login.submit')}
        </Button>
      </form>
    </AuthLayout>
  );
}
