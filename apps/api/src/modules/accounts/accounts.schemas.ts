import { z } from 'zod';
import { isValidTimeZone } from '../../shared/time.js';

export const BUSINESS_KINDS = ['futbol5', 'barberia', 'peluqueria', 'otro'] as const;

const email = z.string().trim().toLowerCase().email('Email inválido').max(160);
/** 8+ caracteres con al menos una letra y un número: lo mínimo razonable sin volver loco a nadie. */
export const password = z
  .string()
  .min(8, 'La contraseña tiene que tener al menos 8 caracteres')
  .max(200)
  .refine((p) => /[a-zA-Z]/.test(p) && /\d/.test(p), 'Usá al menos una letra y un número');
const personName = z.string().trim().min(2).max(80);
const timezone = z.string().refine(isValidTimeZone, 'Zona horaria inválida');
const slug = z
  .string()
  .trim()
  .toLowerCase()
  .min(3)
  .max(50)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Solo minúsculas, números y guiones (ej. barberia-don-corte)');

export const registerSchema = z.object({
  businessName: z.string().trim().min(2).max(80),
  slug: slug.optional(),
  kind: z.enum(BUSINESS_KINDS),
  timezone: timezone.default('America/Argentina/Cordoba'),
  ownerName: personName,
  email,
  password,
});

export const updateBusinessSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    kind: z.enum(BUSINESS_KINDS),
    timezone,
    slotStepMinutes: z.number().int().min(5).max(240),
    autoConfirm: z.boolean(),
    minLeadMinutes: z.number().int().min(0).max(7 * 24 * 60),
    maxAdvanceDays: z.number().int().min(1).max(365),
    cancelLimitHours: z.number().int().min(0).max(14 * 24),
  })
  .partial();

export const createUserSchema = z.object({ name: personName, email, password });

export const changePasswordSchema = z.object({ current: z.string().min(1).max(200), next: password });
