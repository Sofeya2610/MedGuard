import { Router } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { ChannelCreateBody, ChannelPatchBody, PushSubscribeBody } from '@medguard/shared';
import type { AppDeps } from '../../core/deps.js';
import { requireAuth } from '../../core/auth.js';
import { requireRole } from '../../core/rbac.js';
import { validate } from '../../core/validate.js';
import { HttpError } from '../../core/errors.js';
import { ChannelService } from './channels.service.js';

const IdParams = z.object({ id: z.string().uuid() });
const TokenBody = z.object({ token: z.string().min(10).max(200) });

function secretOk(given: string, expected: string | undefined): boolean {
  if (!expected) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function channelRoutes(d: AppDeps, svc = new ChannelService(d)): Router {
  const r = Router();
  const guard = [requireAuth, requireRole('patient', 'caregiver')];

  r.get('/channels', ...guard, (req, res) => void res.json({ items: svc.list(req.user!.id) }));
  r.get('/channels/push/public-key', ...guard, (_req, res) => void res.json({ publicKey: d.config.vapid.publicKey ?? null }));
  r.post('/channels', ...guard, validate(ChannelCreateBody, 'body'), async (req, res) => {
    if (req.body.type === 'telegram') return void res.status(201).json(await svc.telegramLinkCode(req.user!.id));
    res.status(201).json(await svc.addEmail(req.user!.id, req.body.address, req.body));
  });
  r.post('/channels/verify-email', validate(TokenBody, 'body'), (req, res) => void res.json(svc.verifyEmailChannel(req.body.token)));
  r.post('/channels/push/subscribe', ...guard, validate(PushSubscribeBody, 'body'), (req, res) =>
    void res.status(201).json(svc.subscribePush(req.user!.id, req.body)),
  );
  r.post('/channels/telegram/link-code', ...guard, async (req, res) => void res.status(201).json(await svc.telegramLinkCode(req.user!.id)));
  r.patch('/channels/:id', ...guard, validate(IdParams, 'params'), validate(ChannelPatchBody, 'body'), (req, res) =>
    void res.json(svc.patch(req.user!.id, String(req.params.id), req.body)),
  );
  r.delete('/channels/:id', ...guard, validate(IdParams, 'params'), (req, res) => {
    svc.remove(req.user!.id, String(req.params.id));
    res.status(204).end();
  });

  r.post('/telegram/webhook/:secret', async (req, res) => {
    if (d.config.telegram.mode === 'off' || !secretOk(String(req.params.secret), d.config.telegram.webhookSecret))
      throw new HttpError(404, 'not_found');
    await svc.handleTelegramUpdate(req.body);
    res.json({ ok: true });
  });
  return r;
}
