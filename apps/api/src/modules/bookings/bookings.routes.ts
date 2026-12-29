import { Router, type Request, type Response } from 'express';
import { pool } from '../../shared/db.js';
import { parse, uuidParam } from '../../shared/http.js';
import { currentBusiness } from '../auth/auth.routes.js';
import { findBusinessById, findBusinessBySlug } from '../business/business.repo.js';
import {
  cancelBooking,
  confirmBooking,
  createBooking,
  findBookingByToken,
  getBookingForBusiness,
  listBookings,
  rescheduleBooking,
} from './bookings.service.js';
import { createBookingSchema, createSeriesSchema, idempotencyKeySchema, listBookingsQuery, rescheduleSchema } from './bookings.schemas.js';
import { cancelSeries, createSeries } from './series.service.js';
import { startCheckout } from '../payments/payments.service.js';

function idempotencyKey(req: Request): string | undefined {
  const raw = req.header('idempotency-key');
  return raw === undefined ? undefined : parse(idempotencyKeySchema, raw);
}

// ── Panel del negocio (requiere JWT; el router se monta detrás de requireAuth) ──
export const bookingsAdminRouter = Router();

bookingsAdminRouter.get('/', async (req, res) => {
  const business = await currentBusiness(req);
  res.json(await listBookings(pool, business, parse(listBookingsQuery, req.query)));
});

/**
 * Turno fijo semanal ("todos los martes a las 21"). Responde 201 con las semanas creadas y las que
 * se saltearon por estar ocupadas; 409 si no entró ninguna.
 */
bookingsAdminRouter.post('/series', async (req, res) => {
  const business = await currentBusiness(req);
  res.status(201).json(await createSeries(business, parse(createSeriesSchema, req.body)));
});

bookingsAdminRouter.post('/series/:id/cancel', async (req, res) => {
  const business = await currentBusiness(req);
  res.json(await cancelSeries(business, uuidParam(req, 'id')));
});

bookingsAdminRouter.get('/:id', async (req, res) => {
  const business = await currentBusiness(req);
  res.json({ booking: await getBookingForBusiness(pool, business, uuidParam(req, 'id')) });
});

/** Turno cargado a mano por el dueño (teléfono, mostrador): nace CONFIRMED. */
bookingsAdminRouter.post('/', async (req, res) => {
  const business = await currentBusiness(req);
  const body = parse(createBookingSchema, req.body);
  const { booking, replayed } = await createBooking(business, { ...body, idempotencyKey: idempotencyKey(req), source: 'OWNER' });
  res.status(replayed ? 200 : 201).json({ booking, replayed });
});

bookingsAdminRouter.post('/:id/confirm', async (req, res) => {
  const business = await currentBusiness(req);
  res.json({ booking: await confirmBooking(business, uuidParam(req, 'id')) });
});

bookingsAdminRouter.post('/:id/cancel', async (req, res) => {
  const business = await currentBusiness(req);
  res.json({ booking: await cancelBooking(business, uuidParam(req, 'id'), 'OWNER') });
});

bookingsAdminRouter.post('/:id/reschedule', async (req, res) => {
  const business = await currentBusiness(req);
  const { startAt } = parse(rescheduleSchema, req.body);
  res.json({ booking: await rescheduleBooking(business, uuidParam(req, 'id'), startAt, 'OWNER') });
});

// ── Clientes (sin cuenta) ──────────────────────────────────────
/** Crear reserva: acepta `Idempotency-Key` para que un reintento de red no duplique el turno. */
export async function publicCreateBooking(req: Request, res: Response, businessSlug: string): Promise<void> {
  const business = await findBusinessBySlug(pool, businessSlug);
  const body = parse(createBookingSchema, req.body);
  const { booking, replayed } = await createBooking(business, { ...body, idempotencyKey: idempotencyKey(req), source: 'CUSTOMER' });
  if (replayed) res.setHeader('Idempotent-Replay', 'true');
  // Seña: el turno quedó retenido; se arma el checkout y el front redirige a pagar.
  if (booking.payment.status === 'PENDING' && !booking.payment.checkoutUrl) {
    booking.payment.checkoutUrl = (await startCheckout(business, booking.id)).checkoutUrl;
  }
  res.status(replayed ? 200 : 201).json({ booking, replayed });
}

/** Autogestión por link: el token secreto identifica el turno, sin login. */
export const manageRouter = Router();

manageRouter.get('/:token', async (req, res) => {
  const { booking, businessId } = await findBookingByToken(pool, req.params.token!);
  const business = await findBusinessById(pool, businessId);
  res.json({
    booking,
    business: { slug: business.slug, name: business.name, timezone: business.timezone, cancelLimitHours: business.cancelLimitHours },
  });
});

/** Volver a intentar el pago de la seña (p. ej. si cerró la pestaña de Mercado Pago). */
manageRouter.post('/:token/pay', async (req, res) => {
  const { booking, businessId } = await findBookingByToken(pool, req.params.token!);
  const business = await findBusinessById(pool, businessId);
  res.json(await startCheckout(business, booking.id));
});

manageRouter.post('/:token/cancel', async (req, res) => {
  const { booking, businessId } = await findBookingByToken(pool, req.params.token!);
  const business = await findBusinessById(pool, businessId);
  res.json({ booking: await cancelBooking(business, booking.id, 'CUSTOMER') });
});

manageRouter.post('/:token/reschedule', async (req, res) => {
  const { booking, businessId } = await findBookingByToken(pool, req.params.token!);
  const business = await findBusinessById(pool, businessId);
  const { startAt } = parse(rescheduleSchema, req.body);
  res.json({ booking: await rescheduleBooking(business, booking.id, startAt, 'CUSTOMER') });
});
