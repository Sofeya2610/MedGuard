import { Router, type Response } from 'express';
import { ForgotPasswordBody, LoginBody, RegisterBody, ResetPasswordBody, VerifyEmailBody } from '@medguard/shared';
import type { AppDeps } from '../../core/deps.js';
import { validate } from '../../core/validate.js';
import { AuthService, type UserRow } from './service.js';

export const REFRESH_COOKIE = 'mg_refresh';
const COOKIE_PATH = '/api/v1/auth';

function setRefreshCookie(res: Response, deps: AppDeps, token: string) {
  res.cookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    sameSite: 'strict',
    secure: deps.config.cookieSecure,
    path: COOKIE_PATH,
    maxAge: deps.config.refreshTtlDays * 86_400_000,
  });
}

export const publicUser = (u: UserRow) => ({
  id: u.id,
  email: u.email,
  fullName: u.full_name,
  role: u.role,
  timezone: u.timezone,
  locale: u.locale,
});

export function authRoutes(deps: AppDeps): Router {
  const r = Router();
  const svc = new AuthService(deps);
  const session = (res: Response, s: { user: UserRow; accessToken: string; refresh: string }) => {
    setRefreshCookie(res, deps, s.refresh);
    res.json({ accessToken: s.accessToken, expiresIn: deps.config.accessTtlSeconds, user: publicUser(s.user) });
  };

  r.post('/register', validate(RegisterBody, 'body'), async (req, res) => {
    const out = await svc.register(req.body);
    res.status(201).json(out);
  });
  r.post('/verify-email', validate(VerifyEmailBody, 'body'), (req, res) => {
    svc.verifyEmail(req.body.token);
    res.json({ verified: true });
  });
  r.post('/login', validate(LoginBody, 'body'), async (req, res) => {
    session(res, await svc.login(req.body.email, req.body.password));
  });
  r.post('/refresh', (req, res) => {
    session(res, svc.refresh(req.cookies?.[REFRESH_COOKIE]));
  });
  r.post('/logout', (req, res) => {
    svc.logout(req.cookies?.[REFRESH_COOKIE]);
    res.clearCookie(REFRESH_COOKIE, { path: COOKIE_PATH });
    res.status(204).end();
  });
  r.post('/forgot-password', validate(ForgotPasswordBody, 'body'), async (req, res) => {
    await svc.forgotPassword(req.body.email);
    res.status(202).json({ accepted: true });
  });
  r.post('/reset-password', validate(ResetPasswordBody, 'body'), async (req, res) => {
    await svc.resetPassword(req.body.token, req.body.password);
    res.json({ reset: true });
  });
  return r;
}
