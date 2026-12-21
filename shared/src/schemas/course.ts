import { z } from 'zod';
import { hhmm, isoDate, ianaTz } from './common.js';
import { RX_STATUSES } from '../enums.js';

export const ScheduleInput = z.object({
  timeOfDay: hhmm,
  daysOfWeek: z
    .array(z.number().int().min(1).max(7))
    .min(1)
    .max(7)
    .default([1, 2, 3, 4, 5, 6, 7])
    .transform((d) => [...new Set(d)].sort((a, b) => a - b)),
  tz: ianaTz,
  graceMinutes: z.number().int().min(5).max(720).default(60),
});
export type ScheduleInputT = z.infer<typeof ScheduleInput>;

const PrescriptionBase = z.object({
  drugId: z.number().int().positive(),
  doseAmount: z.number().positive().max(100000),
  doseUnit: z.string().trim().min(1).max(20),
  withFood: z.boolean().default(false),
  instructions: z.string().max(1000).optional(),
  startDate: isoDate,
  endDate: isoDate.optional(),
  schedules: z.array(ScheduleInput).max(12).default([]),
  acknowledgedFindingIds: z.array(z.string().min(8).max(64)).default([]),
  acknowledgeUnverified: z.boolean().default(false),
});

export const PrescriptionCreateBody = PrescriptionBase.refine((b) => !b.endDate || b.endDate >= b.startDate, {
  message: 'endDate must be >= startDate',
  path: ['endDate'],
});

export const PrescriptionPatchBody = z
  .object({
    doseAmount: z.number().positive().max(100000),
    doseUnit: z.string().trim().min(1).max(20),
    withFood: z.boolean(),
    instructions: z.string().max(1000).nullable(),
    endDate: isoDate.nullable(),
    status: z.enum(RX_STATUSES),
    acknowledgedFindingIds: z.array(z.string().min(8).max(64)),
    acknowledgeUnverified: z.boolean(),
  })
  .partial();

export const PrescriptionPreviewBody = z.object({ drugId: z.number().int().positive() });
export const SchedulesPutBody = z.object({ schedules: z.array(ScheduleInput).max(12) });
export const CheckCreateBody = z.object({ trigger: z.enum(['manual', 'profile_change']).default('manual') });

export const SnoozeBody = z.object({ minutes: z.union([z.literal(10), z.literal(30), z.literal(60)]) });
export const SkipBody = z.object({ note: z.string().max(500).optional() });
export const TakeBody = z.object({ note: z.string().max(500).optional() }).optional();
