import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createTestApp } from './helpers.js';

/** Two failed logins are allowed per minute and address; returns the status of the third one, sent for `lastIp`. */
async function thirdLogin(env: Record<string, string>, lastIp: string) {
  const ctx = createTestApp({}, { env: { AUTH_RATE_LIMIT_PER_MIN: '2', ...env } });
  const login = (ip: string) =>
    request(ctx.app).post('/api/v1/auth/login').set('X-Forwarded-For', ip).send({ email: 'nobody@x.com', password: 'Wrong-Password-1' });
  await login('203.0.113.1');
  await login('203.0.113.1');
  return (await login(lastIp)).status;
}

describe('client address behind a reverse proxy (TRUST_PROXY)', () => {
  it('behind the proxy every visitor has a separate login limit', async () => {
    expect(await thirdLogin({ TRUST_PROXY: '1' }, '203.0.113.2')).toBe(401);
    expect(await thirdLogin({ TRUST_PROXY: '1' }, '203.0.113.1')).toBe(429);
  });

  it('without a proxy the header is ignored, so it cannot be used to avoid the limit', async () => {
    expect(await thirdLogin({}, '203.0.113.2')).toBe(429);
  });
});
