import { z } from 'zod';

/** Los formularios mandan "" para campos vacíos: lo tratamos como ausente. */
const emptyToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);

const phone = z
  .string()
  .trim()
  .transform((s) => s.replace(/[\s\-().]/g, ''))
  .pipe(z.string().regex(/^\+?\d{8,15}$/, 'Teléfono inválido: usá 8 a 15 dígitos, con código de país si es posible'));

/**
 * El nombre viaja tal cual en los recordatorios ("Hola {nombre}, …") que salen desde el email y el WhatsApp
 * del negocio hacia el contacto que cargó quien reservó. Sin esta regla, cualquiera podría usar el turnero
 * para mandarle links a desconocidos. Se rechazan URLs, dominios, arrobas y saltos de línea.
 */
const LINK_LIKE = /(:\/\/|www\.|@|[a-z0-9-]+\.[a-z]{2,}(?:\/|\b)|[\r\n<>])/i;

const customer = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Ingresá tu nombre')
      .max(80)
      .refine((s) => !LINK_LIKE.test(s), 'El nombre no puede tener links, emails ni dominios'),
    email: z.preprocess(emptyToUndefined, z.string().trim().toLowerCase().email('Email inválido').max(160).optional()),
    phone: z.preprocess(emptyToUndefined, phone.optional()),
  })
  .refine((c) => c.email || c.phone, { message: 'Indicá al menos un email o un teléfono', path: ['email'] });

const isoInstant = z
  .string()
  .datetime({ offset: true, message: 'Fecha/hora ISO-8601 con zona (ej. 2026-01-15T18:00:00Z)' })
  .transform((s) => new Date(s));

export const createBookingSchema = z.object({
  resourceId: z.string().uuid(),
  serviceId: z.string().uuid(),
  startAt: isoInstant,
  customer,
  notes: z.preprocess(emptyToUndefined, z.string().trim().max(500).optional()),
});

export const rescheduleSchema = z.object({ startAt: isoInstant });

export const listBookingsQuery = z.object({
  from: isoInstant.optional(),
  to: isoInstant.optional(),
  status: z.enum(['PENDING', 'CONFIRMED', 'CANCELLED']).optional(),
  resourceId: z.string().uuid().optional(),
  search: z.string().trim().max(80).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const idempotencyKeySchema = z.string().trim().min(8).max(128).regex(/^[\w.:-]+$/, 'Caracteres permitidos: letras, números, _ . : -');

/** Turno fijo semanal: los mismos datos que una reserva + cuántas semanas (incluida la primera). */
export const createSeriesSchema = createBookingSchema.extend({
  weeks: z.number().int().min(2, 'Un turno fijo tiene al menos 2 semanas').max(52, 'Hasta 52 semanas (un año)'),
});

/** Datos del cliente (nombre + email o teléfono), reutilizados por la lista de espera. */
export { customer as customerSchema };
