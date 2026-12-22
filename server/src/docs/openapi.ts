import { z } from 'zod';
import { OpenAPIRegistry, OpenApiGeneratorV31, extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import * as S from '@medguard/shared';

extendZodWithOpenApi(z);

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
type Role = 'patient' | 'caregiver' | 'admin';

const Problem = z
  .object({
    type: z.string(),
    title: z.string(),
    status: z.number().int(),
    detail: z.string(),
    instance: z.string(),
    code: z.string(),
    errors: z.array(z.object({ path: z.string(), message: z.string() })),
  })
  .openapi('Problem', { description: 'RFC 9457 Problem Details' });

const Page = (name: string) => z.object({ items: z.array(z.any()), total: z.number().int(), page: z.number().int(), limit: z.number().int() }).openapi(name);

export function buildOpenApi(): Record<string, any> {
  const registry = new OpenAPIRegistry();
  registry.registerComponent('securitySchemes', 'bearerAuth', { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' });

  // shared zod schemas are registered as named components and referenced from the request bodies below
  const bodies = {
    RegisterBody: S.RegisterBody, VerifyEmailBody: S.VerifyEmailBody, LoginBody: S.LoginBody, ForgotPasswordBody: S.ForgotPasswordBody,
    ResetPasswordBody: S.ResetPasswordBody, UpdateMeBody: S.UpdateMeBody, HealthProfileBody: S.HealthProfileBody, ConsentBody: S.ConsentBody,
    PrescriptionCreateBody: S.PrescriptionCreateBody, PrescriptionPatchBody: S.PrescriptionPatchBody, PrescriptionPreviewBody: S.PrescriptionPreviewBody,
    SchedulesPutBody: S.SchedulesPutBody, CheckCreateBody: S.CheckCreateBody, SnoozeBody: S.SnoozeBody, SkipBody: S.SkipBody,
    ChannelCreateBody: S.ChannelCreateBody, ChannelPatchBody: S.ChannelPatchBody, PushSubscribeBody: S.PushSubscribeBody,
    CareInviteBody: S.CareInviteBody, CareLinkPatchBody: S.CareLinkPatchBody, AdminRuleBody: S.AdminRuleBody, DrugMappingPutBody: S.DrugMappingPutBody,
  } as const;
  // zod 4 schemas bind their methods per instance, so schemas created in @medguard/shared (before the OpenAPI
  // extension runs) cannot be `.openapi()`-registered. We therefore convert them with zod's native JSON Schema
  // generator (2020-12, the dialect OpenAPI 3.1 uses) and register the result as named components.
  const ref: Record<string, { $ref: string }> = {};
  for (const [name, schema] of Object.entries(bodies)) {
    const { $schema: _omit, ...json } = z.toJSONSchema(schema as z.ZodType, { target: 'draft-2020-12', io: 'input', unrepresentable: 'any' }) as Record<string, any>;
    registry.registerComponent('schemas', name, json as any);
    ref[name] = { $ref: `#/components/schemas/${name}` };
  }
  registry.register('Problem', Problem);

  const idParam = z.object({ id: z.string().openapi({ description: 'resource id', example: '3f1c2a9e-0000-4000-8000-000000000000' }) });
  const paging = z.object({ page: z.coerce.number().int().min(1).optional(), limit: z.coerce.number().int().min(1).max(100).optional() });

  function op(
    method: Method, path: string, o: {
      tag: string; summary: string; body?: keyof typeof bodies; query?: z.ZodObject<any>; id?: boolean; auth?: boolean | Role[]; ok?: number;
      okDescription?: string; extra?: Record<number, string>; produces?: string; headers?: z.ZodObject<any>;
    },
  ) {
    const auth = o.auth ?? true;
    const errs = { 422: 'Validation failed', 429: 'Rate limit exceeded (100 req/min per user, 10 req/min on /auth/*)', ...(auth ? { 401: 'Missing or invalid access token' } : {}), ...(Array.isArray(auth) ? { 403: `Requires role: ${auth.join(' | ')}` } : {}), ...(o.id ? { 404: 'Not found' } : {}), ...(o.extra ?? {}) } as Record<number, string>;
    const responses: Record<string, any> = {
      [String(o.ok ?? 200)]: o.produces
        ? { description: o.okDescription ?? 'OK', content: { [o.produces]: { schema: z.string().openapi({ format: 'binary' }) } } }
        : { description: o.okDescription ?? 'OK' },
    };
    for (const [code, description] of Object.entries(errs)) responses[code] = { description, content: { 'application/problem+json': { schema: Problem } } };
    registry.registerPath({
      method, path, tags: [o.tag], summary: o.summary,
      security: auth ? [{ bearerAuth: [] }] : [],
      request: {
        ...(o.body ? { body: { required: true, content: { 'application/json': { schema: ref[o.body]! } } } } : {}),
        ...(o.query ? { query: o.query } : {}),
        ...(o.id ? { params: idParam } : {}),
        ...(o.headers ? { headers: o.headers } : {}),
      },
      responses,
    });
  }
  const P: Role[] = ['patient'];
  const PC: Role[] = ['patient', 'caregiver'];
  const A: Role[] = ['admin'];

  // ---- Auth
  op('post', '/auth/register', { tag: 'Auth', summary: 'Register a patient or caregiver', body: 'RegisterBody', auth: false, ok: 201, extra: { 409: 'Email already registered' } });
  op('post', '/auth/verify-email', { tag: 'Auth', summary: 'Confirm email with the mailed token', body: 'VerifyEmailBody', auth: false, extra: { 400: 'Invalid or expired token' } });
  op('post', '/auth/login', { tag: 'Auth', summary: 'Log in; returns access JWT (≤15 min) and sets the HttpOnly refresh cookie', body: 'LoginBody', auth: false, extra: { 401: 'Invalid credentials', 403: 'Email not verified' } });
  op('post', '/auth/refresh', { tag: 'Auth', summary: 'Rotate the refresh cookie and issue a new access token', auth: false, extra: { 401: 'Missing, expired or reused refresh token (reuse revokes the whole family)' } });
  op('post', '/auth/logout', { tag: 'Auth', summary: 'Revoke the refresh token', auth: false, ok: 204 });
  op('post', '/auth/forgot-password', { tag: 'Auth', summary: 'Request a reset link (always 202, no user enumeration)', body: 'ForgotPasswordBody', auth: false, ok: 202 });
  op('post', '/auth/reset-password', { tag: 'Auth', summary: 'Set a new password with the reset token', body: 'ResetPasswordBody', auth: false, extra: { 400: 'Invalid or expired token' } });
  // ---- Me
  op('get', '/me', { tag: 'Me', summary: 'Current user' });
  op('patch', '/me', { tag: 'Me', summary: 'Update name, time zone (IANA), locale', body: 'UpdateMeBody' });
  op('delete', '/me', { tag: 'Me', summary: 'Delete the account (soft delete; purged after 30 days)', ok: 204 });
  op('get', '/me/health-profile', { tag: 'Me', summary: 'Health profile (requires health_data consent)', auth: P, extra: { 403: 'consent_required or wrong role' } });
  op('put', '/me/health-profile', { tag: 'Me', summary: 'Replace health profile; ICD-10 codes validated', body: 'HealthProfileBody', auth: P });
  op('get', '/me/consents', { tag: 'Me', summary: 'List consents' });
  op('post', '/me/consents', { tag: 'Me', summary: 'Grant a consent', body: 'ConsentBody' });
  op('delete', '/me/consents/{type}', { tag: 'Me', summary: 'Revoke a consent', ok: 204, extra: { 404: 'No active consent of this type' } });
  // ---- Catalog
  op('get', '/drugs', { tag: 'Catalog', summary: 'Fuzzy drug search (uk/ru/en spellings)', query: z.object({ q: z.string().optional(), limit: z.coerce.number().int().min(1).max(50).optional() }) });
  op('get', '/drugs/{id}', { tag: 'Catalog', summary: 'Drug with active substances', id: true });
  op('get', '/drugs/{id}/label', { tag: 'Catalog', summary: 'openFDA label text (cached; degraded:true when the service is down)', id: true });
  op('get', '/conditions', { tag: 'Catalog', summary: 'ICD-10 reference search', query: z.object({ q: z.string().optional() }) });
  // ---- Course
  op('get', '/prescriptions', { tag: 'Course', summary: 'List own prescriptions', auth: P, query: paging.extend({ status: z.enum(S.RX_STATUSES).optional() }) });
  op('post', '/prescriptions/preview-check', { tag: 'Course', summary: 'Compatibility preview of a candidate drug (writes nothing, cached)', body: 'PrescriptionPreviewBody', auth: P });
  op('post', '/prescriptions', {
    tag: 'Course', summary: 'Create a course atomically (BR-02: major findings need acknowledgement)', body: 'PrescriptionCreateBody', auth: P, ok: 201,
    headers: z.object({ 'Idempotency-Key': z.string().optional() }),
    extra: { 409: 'Duplicate active prescription / idempotency key reused', 422: 'Validation failed, acknowledge_required or acknowledge_unverified_required' },
  });
  op('get', '/prescriptions/{id}', { tag: 'Course', summary: 'One prescription', id: true, auth: P });
  op('patch', '/prescriptions/{id}', { tag: 'Course', summary: 'Change dose/status (dose change re-runs the check)', body: 'PrescriptionPatchBody', id: true, auth: P, extra: { 409: 'Illegal status transition' } });
  op('delete', '/prescriptions/{id}', { tag: 'Course', summary: 'Cancel the course (history kept)', id: true, auth: P, ok: 204 });
  op('get', '/prescriptions/{id}/schedules', { tag: 'Course', summary: 'Active schedules', id: true, auth: P });
  op('put', '/prescriptions/{id}/schedules', { tag: 'Course', summary: 'Replace schedules (only future planned events change)', body: 'SchedulesPutBody', id: true, auth: P });
  // ---- Checks
  op('post', '/checks', { tag: 'Checks', summary: 'Run a full check of the active course', body: 'CheckCreateBody', auth: P, ok: 201 });
  op('get', '/checks', { tag: 'Checks', summary: 'Check history', auth: P, query: paging });
  op('get', '/checks/{id}', { tag: 'Checks', summary: 'One check with snapshot findings', id: true, auth: P });
  op('post', '/findings/{id}/acknowledge', { tag: 'Checks', summary: 'Acknowledge a stored finding (BR-02)', id: true, auth: P });
  // ---- Intake
  op('get', '/intake/today', { tag: 'Intake', summary: "Today's doses in the user's time zone", auth: P });
  op('get', '/intake', { tag: 'Intake', summary: 'Intake history', auth: P, query: paging.extend({ from: z.string().optional(), to: z.string().optional(), drugId: z.coerce.number().int().optional() }) });
  op('post', '/intake/{id}/take', { tag: 'Intake', summary: 'Mark taken (Bearer access token or signed action token)', id: true, auth: P, extra: { 409: 'Illegal transition' } });
  op('post', '/intake/{id}/snooze', { tag: 'Intake', summary: 'Snooze 10/30/60 min', body: 'SnoozeBody', id: true, auth: P, extra: { 409: 'Illegal transition' } });
  op('post', '/intake/{id}/skip', { tag: 'Intake', summary: 'Skip deliberately', body: 'SkipBody', id: true, auth: P, extra: { 409: 'Illegal transition' } });
  op('get', '/adherence', { tag: 'Intake', summary: 'Adherence T/(D−S)×100 % over 7/30/90 days', auth: P, query: z.object({ days: z.coerce.number().int().optional(), drugId: z.coerce.number().int().optional() }) });
  // ---- Channels
  op('get', '/channels', { tag: 'Notifications', summary: 'Notification channels', auth: PC });
  op('post', '/channels', { tag: 'Notifications', summary: 'Add an email channel (verification mail) or request a Telegram link code', body: 'ChannelCreateBody', auth: PC, ok: 201 });
  op('patch', '/channels/{id}', { tag: 'Notifications', summary: 'Enable/disable, quiet hours', body: 'ChannelPatchBody', id: true, auth: PC });
  op('delete', '/channels/{id}', { tag: 'Notifications', summary: 'Remove a channel', id: true, auth: PC, ok: 204 });
  op('post', '/channels/verify-email', { tag: 'Notifications', summary: 'Verify an email channel with the mailed token', body: 'VerifyEmailBody', auth: false });
  op('post', '/channels/push/subscribe', { tag: 'Notifications', summary: 'Store a Web Push subscription', body: 'PushSubscribeBody', auth: PC, ok: 201 });
  op('get', '/channels/push/public-key', { tag: 'Notifications', summary: 'VAPID public key', auth: PC });
  op('post', '/channels/telegram/link-code', { tag: 'Notifications', summary: 'Single-use 10-minute Telegram link code with a direct link to the bot (botUrl)', auth: PC, ok: 201 });
  op('post', '/telegram/webhook/{secret}', { tag: 'Notifications', summary: 'Telegram bot webhook (secret in path)', auth: false, extra: { 404: 'Wrong secret or webhook mode off' } });
  op('get', '/notifications', { tag: 'Notifications', summary: 'In-app feed of the patient or caregiver, newest first, with the unread count', auth: PC, query: paging.extend({ unread: z.enum(['true', 'false']).optional() }) });
  op('post', '/notifications/read-all', { tag: 'Notifications', summary: 'Mark every feed item as read', auth: PC });
  op('post', '/notifications/{id}/read', { tag: 'Notifications', summary: 'Mark one feed item as read', id: true, auth: PC, ok: 204 });
  // ---- Care
  op('get', '/care/links', { tag: 'Care', summary: 'Care links (own invitations or incoming invitations)', auth: PC });
  op('post', '/care/links', { tag: 'Care', summary: 'Invite a caregiver by email', body: 'CareInviteBody', auth: P, ok: 201, extra: { 409: 'Already invited' } });
  op('patch', '/care/links/{id}', { tag: 'Care', summary: 'Accept / revoke / change permissions', body: 'CareLinkPatchBody', id: true, auth: PC });
  op('get', '/care/patients', { tag: 'Care', summary: 'Patients of an accepted caregiver', auth: ['caregiver'] });
  op('get', '/care/patients/{id}/adherence', { tag: 'Care', summary: 'Patient adherence (accepted link + can_view_history)', id: true, auth: ['caregiver'] });
  op('get', '/care/patients/{id}/intake', { tag: 'Care', summary: 'Patient intake history', id: true, auth: ['caregiver'] });
  // ---- Reports
  const range = z.object({ from: z.string().optional(), to: z.string().optional(), patientId: z.string().optional() });
  op('get', '/reports/adherence.pdf', { tag: 'Reports', summary: 'Adherence report (PDF, disclaimer in footer)', auth: PC, query: range, produces: 'application/pdf' });
  op('get', '/reports/course.pdf', { tag: 'Reports', summary: 'Course and last compatibility check (PDF)', auth: PC, query: range, produces: 'application/pdf' });
  op('get', '/reports/intake.csv', { tag: 'Reports', summary: 'Intake log (CSV, UTF-8 BOM)', auth: PC, query: range, produces: 'text/csv' });
  // ---- Admin
  op('post', '/admin/sync/{source}', { tag: 'Admin', summary: 'Run a data synchronisation (drlz | ddinter | rxnorm-map)', auth: A, extra: { 409: 'A run of this source is already in progress' } });
  op('get', '/admin/sync-runs', { tag: 'Admin', summary: 'Synchronisation history', auth: A, query: paging });
  op('get', '/admin/drug-mapping', { tag: 'Admin', summary: 'Drugs without active substances', auth: A, query: paging });
  op('put', '/admin/drug-mapping', { tag: 'Admin', summary: 'Map a drug to substances manually', body: 'DrugMappingPutBody', auth: A });
  op('get', '/admin/rules', { tag: 'Admin', summary: 'Manual interaction / contraindication rules', auth: A });
  op('post', '/admin/rules', { tag: 'Admin', summary: 'Add a manual rule', body: 'AdminRuleBody', auth: A, ok: 201 });
  op('delete', '/admin/rules/{id}', { tag: 'Admin', summary: 'Delete a manual rule (i-<n> | c-<n>)', id: true, auth: A, ok: 204 });
  // ---- Ops
  op('get', '/health', { tag: 'Ops', summary: 'Liveness + DB check', auth: false });
  op('get', '/dev/outbox', { tag: 'Ops', summary: 'Captured mails (non-production only)', auth: false });
  registry.registerPath({ method: 'get', path: '/metrics', tags: ['Ops'], summary: 'Prometheus metrics (served at the server root, not under /api/v1)', responses: { 200: { description: 'text/plain' } } });
  void Page;

  const gen = new OpenApiGeneratorV31(registry.definitions);
  const doc = gen.generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'MedGuard API',
      version: '1.0.0',
      description:
        'REST API of MedGuard — medication compatibility and intake reminders. Reference tool only: not medical advice. ' +
        'Errors follow RFC 9457 (application/problem+json). Pagination: ?page=&limit= → {items,total,page,limit}.',
    },
    servers: [{ url: '/api/v1' }],
    tags: ['Auth', 'Me', 'Catalog', 'Course', 'Checks', 'Intake', 'Notifications', 'Care', 'Reports', 'Admin', 'Ops'].map((name) => ({ name })),
  });
  return doc as Record<string, any>;
}
