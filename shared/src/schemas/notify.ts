import { z } from 'zod';
import { hhmm } from './common.js';

export const ChannelCreateBody = z.discriminatedUnion('type', [
  z.object({ type: z.literal('email'), address: z.string().trim().toLowerCase().email().max(254), quietFrom: hhmm.optional(), quietTo: hhmm.optional() }),
  z.object({ type: z.literal('telegram'), quietFrom: hhmm.optional(), quietTo: hhmm.optional() }),
]);
export const ChannelPatchBody = z
  .object({ enabled: z.boolean(), quietFrom: hhmm.nullable(), quietTo: hhmm.nullable() })
  .partial();
export const PushSubscribeBody = z.object({
  endpoint: z.string().url().max(500),
  keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
  quietFrom: hhmm.optional(),
  quietTo: hhmm.optional(),
});

export const CareInviteBody = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  canViewHistory: z.boolean().default(true),
  receiveMissedAlerts: z.boolean().default(true),
  receiveIntakeAlerts: z.boolean().default(true),
});
export const CareLinkPatchBody = z.object({
  status: z.enum(['accepted', 'revoked']).optional(),
  canViewHistory: z.boolean().optional(),
  receiveMissedAlerts: z.boolean().optional(),
  receiveIntakeAlerts: z.boolean().optional(),
});

export const AdminRuleBody = z.object({
  kind: z.enum(['interaction', 'contraindication']),
  substanceA: z.string().min(1).max(200),
  substanceB: z.string().min(1).max(200).optional(),
  conditionCode: z.string().min(1).max(10).optional(),
  severity: z.enum(['major', 'moderate', 'minor', 'unknown']),
  mechanism: z.string().max(1000).optional(),
  recommendation: z.string().max(1000).optional(),
  note: z.string().max(1000).optional(),
});
export const DrugMappingPutBody = z.object({
  drugId: z.number().int().positive(),
  substances: z.array(z.string().min(1).max(200)).min(1).max(20),
});
