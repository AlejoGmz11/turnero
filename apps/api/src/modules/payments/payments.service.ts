import { env } from '../../config/env.js';
import { pool, withTransaction } from '../../shared/db.js';
import { AppError, isExclusionViolation, notFound, unprocessable } from '../../shared/errors.js';
import { logger } from '../../shared/logger.js';
import { findBusinessById, type Business } from '../business/business.repo.js';
import { scheduleReminders, skipPendingReminders } from '../notifications/notifications.service.js';
import { notifyWaitlist } from '../waitlist/waitlist.service.js';
import { getPaymentProvider, MockPaymentProvider } from './provider.js';

interface PendingRow {
  id: string;
  business_id: string;
  business_name: string;
  service_name: string;
  resource_name: string;
  deposit_cents: number;
  customer_email: string | null;
  manage_token: string;
  payment_due_at: Date;
  payment_url: string | null;
}

/**
 * Crea (o reutiliza) el checkout de la seña de una reserva PENDIENTE de pago y devuelve la URL.
 * Va FUERA de la transacción de la reserva: es una llamada de red y no tiene que retener el lock
 * del recurso. Si el proveedor falla, la reserva se cancela al toque para no dejar el horario tomado.
 */
export async function startCheckout(business: Business, bookingId: string): Promise<{ checkoutUrl: string; dueAt: string }> {
  const { rows } = await pool.query<PendingRow>(
    `SELECT b.id, b.business_id, biz.name AS business_name, s.name AS service_name, r.name AS resource_name, b.deposit_cents,
            b.customer_email, b.manage_token, b.payment_due_at, b.payment_url
     FROM bookings b JOIN businesses biz ON biz.id = b.business_id JOIN services s ON s.id = b.service_id JOIN resources r ON r.id = b.resource_id
     WHERE b.id = $1 AND b.business_id = $2 AND b.payment_status = 'PENDING' AND b.status = 'PENDING'`,
    [bookingId, business.id],
  );
  const b = rows[0];
  if (!b) throw unprocessable('NO_PAYMENT_PENDING', 'Este turno no tiene una seña pendiente');
  if (b.payment_due_at <= new Date()) throw unprocessable('PAYMENT_EXPIRED', 'Venció el tiempo para pagar la seña. Reservá de nuevo.');
  if (b.payment_url) return { checkoutUrl: b.payment_url, dueAt: b.payment_due_at.toISOString() };

  try {
    const { ref, checkoutUrl } = await getPaymentProvider().createCheckout({
      bookingId: b.id,
      title: `Seña ${b.service_name} · ${b.resource_name} — ${b.business_name}`,
      amountCents: b.deposit_cents,
      payerEmail: b.customer_email,
      returnUrl: `${env.PUBLIC_WEB_URL}/manage/${b.manage_token}?pago=1`,
      expiresAt: b.payment_due_at,
    });
    await pool.query('UPDATE bookings SET payment_ref = $2, payment_url = $3, updated_at = now() WHERE id = $1', [b.id, ref, checkoutUrl]);
    return { checkoutUrl, dueAt: b.payment_due_at.toISOString() };
  } catch (err) {
    logger.error('No se pudo crear el checkout de la seña', { bookingId, err });
    await expireBooking(b.id, 'payment_unavailable');
    throw new AppError(502, 'PAYMENT_UNAVAILABLE', 'No pudimos iniciar el pago de la seña. Probá de nuevo en un rato.');
  }
}

/**
 * Llegó un pago (webhook o simulador). Se vuelve a consultar al proveedor (nunca se confía en el
 * cuerpo del webhook) y, si está aprobado y cubre la seña, el turno se confirma.
 * Idempotente: `payment_id` es UNIQUE y el UPDATE exige payment_status PENDING, así un webhook
 * repetido o dos notificaciones a la vez confirman una sola vez.
 */
export async function handlePayment(paymentId: string): Promise<'confirmed' | 'ignored' | 'late'> {
  const p = await getPaymentProvider().getPayment(paymentId);
  if (p.status !== 'approved' || !p.bookingId || !/^[0-9a-f-]{36}$/i.test(p.bookingId)) return 'ignored';

  return withTransaction(async (tx) => {
    const { rows } = await tx.query<{ id: string; status: string; payment_status: string; deposit_cents: number; start_at: Date; customer_email: string | null; customer_phone: string | null; business_id: string }>(
      'SELECT id, status, payment_status, deposit_cents, start_at, customer_email, customer_phone, business_id FROM bookings WHERE id = $1 FOR UPDATE',
      [p.bookingId],
    );
    const b = rows[0];
    if (!b || b.payment_status === 'PAID') return 'ignored';
    if (p.amountCents < b.deposit_cents) {
      logger.warn('Pago menor a la seña: no se confirma', { bookingId: b.id, paid: p.amountCents, deposit: b.deposit_cents });
      return 'ignored';
    }

    if (b.payment_status === 'PENDING') {
      await tx.query(
        `UPDATE bookings SET status = 'CONFIRMED', payment_status = 'PAID', payment_id = $2, paid_at = now(), updated_at = now() WHERE id = $1`,
        [b.id, p.id],
      );
      await scheduleReminders(tx, { id: b.id, startAt: b.start_at, email: b.customer_email, phone: b.customer_phone }, new Date());
      return 'confirmed';
    }

    // Pagó tarde (la reserva ya había vencido): se intenta recuperar el turno si el horario sigue libre.
    await tx.query('SAVEPOINT late');
    try {
      await tx.query(
        `UPDATE bookings SET status = 'CONFIRMED', payment_status = 'PAID', payment_id = $2, paid_at = now(), cancelled_at = NULL, updated_at = now() WHERE id = $1`,
        [b.id, p.id],
      );
      await tx.query('RELEASE SAVEPOINT late');
      await scheduleReminders(tx, { id: b.id, startAt: b.start_at, email: b.customer_email, phone: b.customer_phone }, new Date());
      return 'confirmed';
    } catch (err) {
      await tx.query('ROLLBACK TO SAVEPOINT late');
      if (!isExclusionViolation(err)) throw err;
      // Otro ya tomó el horario: queda registrado el pago para que el negocio lo devuelva.
      await tx.query('UPDATE bookings SET payment_id = $2, paid_at = now(), updated_at = now() WHERE id = $1', [b.id, p.id]);
      logger.warn('Seña pagada después de vencer y con el horario ya tomado: hay que devolverla', { bookingId: b.id, paymentId: p.id });
      return 'late';
    }
  });
}

async function expireBooking(id: string, reason: string): Promise<boolean> {
  return withTransaction(async (tx) => {
    const { rows } = await tx.query<{ id: string; business_id: string; resource_id: string; start_at: Date }>(
      `UPDATE bookings SET status = 'CANCELLED', payment_status = 'EXPIRED', cancelled_at = now(), updated_at = now()
       WHERE id = $1 AND payment_status = 'PENDING' AND status = 'PENDING' RETURNING id, business_id, resource_id, start_at`,
      [id],
    );
    const b = rows[0];
    if (!b) return false;
    await skipPendingReminders(tx, b.id, reason);
    const business = await findBusinessById(tx, b.business_id);
    await notifyWaitlist(tx, business, { bookingId: b.id, resourceId: b.resource_id, startAt: b.start_at });
    return true;
  });
}

/** Libera los horarios retenidos cuya seña no se pagó a tiempo. Lo corre el worker en cada ciclo. */
export async function expireUnpaid(now: Date = new Date()): Promise<number> {
  const { rows } = await pool.query<{ id: string }>(
    `SELECT id FROM bookings WHERE payment_status = 'PENDING' AND status = 'PENDING' AND payment_due_at <= $1 ORDER BY payment_due_at LIMIT 200`,
    [now],
  );
  let n = 0;
  for (const r of rows) if (await expireBooking(r.id, 'payment_expired')) n++;
  return n;
}

/** Botón "Pagar" del checkout simulado. Solo existe con PAYMENT_PROVIDER=mock. */
export async function approveMock(bookingId: string, ref: string): Promise<'confirmed' | 'ignored' | 'late'> {
  const provider = getPaymentProvider();
  if (!(provider instanceof MockPaymentProvider)) throw notFound('ROUTE_NOT_FOUND', 'No existe');
  const { rows } = await pool.query<{ deposit_cents: number }>('SELECT deposit_cents FROM bookings WHERE id = $1 AND payment_ref = $2', [bookingId, ref]);
  if (!rows[0]) throw notFound('BOOKING_NOT_FOUND', 'El pago simulado no corresponde a ninguna reserva');
  return handlePayment(provider.approve(bookingId, rows[0].deposit_cents).id);
}
