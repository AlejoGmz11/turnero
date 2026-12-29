import { z } from 'zod';

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$|^24:00$/, 'Formato HH:MM (00:00–24:00)');
const isoInstant = z
  .string()
  .datetime({ offset: true, message: 'Fecha/hora ISO-8601 con zona (ej. 2026-01-15T18:00:00Z)' })
  .transform((s) => new Date(s));

export const createResourceSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(300).nullish(),
  serviceIds: z.array(z.string().uuid()).max(100).default([]),
});

export const updateResourceSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    description: z.string().trim().max(300).nullable(),
    active: z.boolean(),
    serviceIds: z.array(z.string().uuid()).max(100),
  })
  .partial();

export const createServiceSchema = z.object({
  name: z.string().trim().min(1).max(80),
  durationMinutes: z.number().int().min(5).max(480),
  priceCents: z.number().int().min(0).default(0),
  /** Seña online que se cobra al reservar (0 = sin seña). */
  depositCents: z.number().int().min(0).max(100_000_000).default(0),
});

export const updateServiceSchema = createServiceSchema.partial().extend({ active: z.boolean().optional() });

export const replaceRulesSchema = z.object({
  rules: z
    .array(
      z.object({
        weekday: z.number().int().min(1).max(7),
        start: hhmm,
        end: hhmm,
      }),
    )
    .max(70),
});

export const createBlockSchema = z.object({
  resourceId: z.string().uuid(),
  startAt: isoInstant,
  endAt: isoInstant,
  reason: z.string().trim().max(200).nullish(),
});

export const listBlocksQuery = z.object({
  resourceId: z.string().uuid().optional(),
  from: isoInstant.optional(),
  to: isoInstant.optional(),
});
