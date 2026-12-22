import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createTestApp } from '../../test/helpers.js';

/** every path of the REST catalog in docs/CLAUDE_CODE_PLAN.md (as `METHOD /path`) */
const CATALOG = [
  'POST /auth/register', 'POST /auth/verify-email', 'POST /auth/login', 'POST /auth/refresh', 'POST /auth/logout', 'POST /auth/forgot-password', 'POST /auth/reset-password',
  'GET /me', 'PATCH /me', 'GET /me/health-profile', 'PUT /me/health-profile', 'GET /me/consents', 'POST /me/consents', 'DELETE /me/consents/{type}', 'DELETE /me',
  'GET /drugs', 'GET /drugs/{id}', 'GET /drugs/{id}/label', 'GET /conditions',
  'GET /prescriptions', 'POST /prescriptions/preview-check', 'POST /prescriptions', 'PATCH /prescriptions/{id}', 'DELETE /prescriptions/{id}', 'GET /prescriptions/{id}/schedules', 'PUT /prescriptions/{id}/schedules',
  'POST /checks', 'GET /checks', 'GET /checks/{id}', 'POST /findings/{id}/acknowledge',
  'GET /intake/today', 'GET /intake', 'POST /intake/{id}/take', 'POST /intake/{id}/snooze', 'POST /intake/{id}/skip', 'GET /adherence',
  'GET /channels', 'POST /channels', 'PATCH /channels/{id}', 'DELETE /channels/{id}', 'POST /channels/push/subscribe', 'GET /channels/push/public-key', 'POST /channels/telegram/link-code', 'POST /telegram/webhook/{secret}',
  'GET /notifications', 'POST /notifications/read-all', 'POST /notifications/{id}/read',
  'GET /care/links', 'POST /care/links', 'PATCH /care/links/{id}', 'GET /care/patients', 'GET /care/patients/{id}/adherence', 'GET /care/patients/{id}/intake',
  'GET /reports/adherence.pdf', 'GET /reports/course.pdf', 'GET /reports/intake.csv',
  'POST /admin/sync/{source}', 'GET /admin/sync-runs', 'GET /admin/drug-mapping', 'PUT /admin/drug-mapping', 'GET /admin/rules', 'POST /admin/rules', 'DELETE /admin/rules/{id}',
  'GET /health', 'GET /metrics', 'GET /dev/outbox',
];

describe('OpenAPI (Task 15)', () => {
  it('GET /api/docs.json is a valid OpenAPI 3 document containing every path of the REST catalog', async () => {
    const { app } = createTestApp();
    const r = await request(app).get('/api/docs.json');
    expect(r.status).toBe(200);
    const doc = r.body;
    expect(doc.openapi).toMatch(/^3\./);
    expect(doc.info.title).toBe('MedGuard API');
    expect(doc.servers[0].url).toBe('/api/v1');
    for (const entry of CATALOG) {
      const [method, path] = entry.split(' ') as [string, string];
      expect(doc.paths[path]?.[method.toLowerCase()], entry).toBeTruthy();
    }
    for (const [path, item] of Object.entries<any>(doc.paths)) {
      for (const [m, opn] of Object.entries<any>(item)) {
        expect(Object.keys(opn.responses ?? {}).length, `${m} ${path}`).toBeGreaterThan(0);
        expect(opn.tags?.length, `${m} ${path}`).toBeGreaterThan(0);
      }
    }
  });

  it('request bodies reference the shared zod schemas as named components', async () => {
    const { app } = createTestApp();
    const doc = (await request(app).get('/api/docs.json')).body;
    const refOf = (path: string, m: string) => doc.paths[path][m].requestBody.content['application/json'].schema.$ref;
    expect(refOf('/auth/register', 'post')).toBe('#/components/schemas/RegisterBody');
    expect(refOf('/prescriptions', 'post')).toBe('#/components/schemas/PrescriptionCreateBody');
    expect(refOf('/intake/{id}/snooze', 'post')).toBe('#/components/schemas/SnoozeBody');
    const reg = doc.components.schemas.RegisterBody;
    expect(reg.required).toEqual(expect.arrayContaining(['email', 'password', 'fullName']));
    expect(reg.properties.password.minLength).toBe(10);
    expect(doc.components.schemas.Problem.properties.status).toBeTruthy();
    expect(doc.components.securitySchemes.bearerAuth.scheme).toBe('bearer');
  });

  it('errors are documented as application/problem+json; auth routes are marked secured / public correctly', async () => {
    const { app } = createTestApp();
    const doc = (await request(app).get('/api/docs.json')).body;
    expect(doc.paths['/prescriptions'].post.responses['422'].content['application/problem+json']).toBeTruthy();
    expect(doc.paths['/prescriptions'].post.security).toEqual([{ bearerAuth: [] }]);
    expect(doc.paths['/auth/login'].post.security).toEqual([]);
    expect(doc.paths['/prescriptions'].post.parameters.some((p: any) => p.name === 'Idempotency-Key')).toBe(true);
  });

  it('GET /api/docs serves the Swagger UI page', async () => {
    const { app } = createTestApp();
    const r = await request(app).get('/api/docs/');
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toMatch(/text\/html/);
    expect(r.text).toMatch(/swagger/i);
  });
});
