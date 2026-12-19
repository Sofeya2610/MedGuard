import { z } from 'zod';
import { email, ianaTz } from './common.js';

export const password = z.string().min(10, 'password must be at least 10 characters').max(128);

export const RegisterBody = z.object({
  email,
  password,
  fullName: z.string().trim().min(1).max(120),
  role: z.enum(['patient', 'caregiver']).default('patient'),
  timezone: ianaTz.optional(),
  locale: z.enum(['uk', 'en']).optional(),
});
export const VerifyEmailBody = z.object({ token: z.string().min(10).max(200) });
export const LoginBody = z.object({ email, password: z.string().min(1).max(128) });
export const ForgotPasswordBody = z.object({ email });
export const ResetPasswordBody = z.object({ token: z.string().min(10).max(200), password });

export const UpdateMeBody = z
  .object({
    fullName: z.string().trim().min(1).max(120),
    timezone: ianaTz,
    locale: z.enum(['uk', 'en']),
  })
  .partial();

export const HealthProfileBody = z.object({
  birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  sex: z.enum(['F', 'M', 'O']).nullable().optional(),
  conditions: z.array(z.string().trim().min(2).max(10)).max(50).default([]),
  allergies: z.array(z.string().trim().min(1).max(60)).max(50).default([]),
});

export const ConsentBody = z.object({
  type: z.enum(['health_data', 'notifications', 'terms']),
  version: z.string().min(1).max(20),
});
