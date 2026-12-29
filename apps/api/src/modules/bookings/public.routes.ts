import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../shared/db.js';
import { parse } from '../../shared/http.js';
import { bookingContactRateLimit, publicBookingRateLimit } from '../../shared/rate-limit.js';
import { findBusinessBySlug, listBusinesses } from '../business/business.repo.js';
import { getAvailability } from '../calendar/calendar.service.js';
import { dateSchema } from '../calendar/calendar.routes.js';
import { listResources, listServices } from '../resources/resources.service.js';
import { joinWaitlist } from '../waitlist/waitlist.service.js';
import { customerSchema } from './bookings.schemas.js';
import { manageRouter, publicCreateBooking } from './bookings.routes.js';

const availabilityQuery = z.object({
  serviceId: z.string().uuid(),
  date: dateSchema,
  resourceId: z.string().uuid().optional(),
});

/** API pública para clientes (sin login). Los links de autogestión van primero para no chocar con `/:slug`. */
export const publicRouter = Router();

publicRouter.use('/manage', manageRouter);

publicRouter.get('/businesses', async (_req, res) => {
  res.json({ businesses: await listBusinesses(pool) });
});

/** Catálogo para armar la pantalla de reserva: negocio, servicios activos y recursos activos. */
publicRouter.get('/:slug', async (req, res) => {
  const business = await findBusinessBySlug(pool, req.params.slug!);
  const [services, resources] = await Promise.all([
    listServices(pool, business.id, { onlyActive: true }),
    listResources(pool, business.id, { onlyActive: true }),
  ]);
  res.json({
    business: {
      slug: business.slug,
      name: business.name,
      kind: business.kind,
      timezone: business.timezone,
      autoConfirm: business.autoConfirm,
      slotStepMinutes: business.slotStepMinutes,
      maxAdvanceDays: business.maxAdvanceDays,
      cancelLimitHours: business.cancelLimitHours,
    },
    services: services.map((s) => ({ id: s.id, name: s.name, durationMinutes: s.durationMinutes, priceCents: s.priceCents, depositCents: s.depositCents, resourceIds: s.resourceIds })),
    resources: resources.map((r) => ({ id: r.id, name: r.name, description: r.description })),
  });
});

publicRouter.get('/:slug/availability', async (req, res) => {
  const business = await findBusinessBySlug(pool, req.params.slug!);
  res.json(await getAvailability(pool, business, parse(availabilityQuery, req.query)));
});

publicRouter.post('/:slug/bookings', publicBookingRateLimit, bookingContactRateLimit, (req, res) => publicCreateBooking(req, res, req.params.slug as string));

const waitlistSchema = z.object({
  serviceId: z.string().uuid(),
  resourceId: z.string().uuid().optional(),
  date: dateSchema,
  customer: customerSchema,
});

/** Lista de espera: "avisame si se libera un horario ese día". Mismos topes que la reserva pública. */
publicRouter.post('/:slug/waitlist', publicBookingRateLimit, bookingContactRateLimit, async (req, res) => {
  const business = await findBusinessBySlug(pool, req.params.slug as string);
  res.status(201).json(await joinWaitlist(pool, business, parse(waitlistSchema, req.body)));
});
