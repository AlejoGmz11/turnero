import { DateTime } from 'luxon';
import { withTransaction } from '../../shared/db.js';
import { AppError, isRaceLoss, notFound } from '../../shared/errors.js';
import type { Business } from '../business/business.repo.js';
import { skipPendingReminders } from '../notifications/notifications.service.js';
import { lockResource } from '../resources/resources.service.js';
import { notifyWaitlist } from '../waitlist/waitlist.service.js';
import { insertBookingTx, type BookingView } from './bookings.service.js';

export interface CreateSeriesInput {
  resourceId: string;
  serviceId: string;
  /** Primera semana. Las siguientes caen el mismo día de la semana a la MISMA hora local. */
  startAt: Date;
  weeks: number;
  customer: { name: string; email?: string | null; phone?: string | null };
  notes?: string | null;
}

export interface SeriesResult {
  seriesId: string;
  created: BookingView[];
  /** Semanas que no se pudieron reservar (ocupadas, bloqueadas, fuera de horario…), con el motivo. */
  skipped: { startAt: string; code: string; message: string }[];
}

/** Las N fechas de la serie: misma hora de pared local cada semana (si cambia el horario de verano, sigue a las 21). */
export function weeklyStarts(first: Date, weeks: number, timezone: string): Date[] {
  const base = DateTime.fromJSDate(first, { zone: timezone });
  return Array.from({ length: weeks }, (_, i) => base.plus({ weeks: i }).toJSDate());
}

/**
 * Turno fijo semanal, cargado por el dueño. Todo pasa en UNA transacción con el lock del recurso
 * tomado, y cada semana se intenta dentro de un SAVEPOINT: si una choca (otro turno, un bloqueo,
 * fuera de horario) se deshace solo esa y se informa, sin perder las demás. Si no entra ninguna,
 * no se crea nada.
 */
export async function createSeries(business: Business, input: CreateSeriesInput, now: Date = new Date()): Promise<SeriesResult> {
  const starts = weeklyStarts(input.startAt, input.weeks, business.timezone);
  const local = DateTime.fromJSDate(input.startAt, { zone: business.timezone });

  const result = await withTransaction(async (tx) => {
    await lockResource(tx, business.id, input.resourceId);
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO booking_series (business_id, resource_id, service_id, weekday, local_time, weeks, first_start_at,
                                   customer_name, customer_email, customer_phone, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [
        business.id,
        input.resourceId,
        input.serviceId,
        local.weekday,
        local.toFormat('HH:mm'),
        input.weeks,
        input.startAt,
        input.customer.name,
        input.customer.email ?? null,
        input.customer.phone ?? null,
        input.notes ?? null,
      ],
    );
    const seriesId = rows[0]!.id;
    const created: BookingView[] = [];
    const skipped: SeriesResult['skipped'] = [];

    for (const startAt of starts) {
      await tx.query('SAVEPOINT week');
      try {
        const { booking } = await insertBookingTx(tx, business, { ...input, startAt, source: 'OWNER', seriesId }, now);
        await tx.query('RELEASE SAVEPOINT week');
        created.push(booking);
      } catch (err) {
        await tx.query('ROLLBACK TO SAVEPOINT week');
        if (isRaceLoss(err)) skipped.push({ startAt: startAt.toISOString(), code: 'SLOT_TAKEN', message: 'Ya hay un turno en ese horario' });
        else if (err instanceof AppError && err.status === 422) skipped.push({ startAt: startAt.toISOString(), code: err.code, message: err.message });
        else throw err; // un error que no es de esta semana (recurso inexistente, base caída…) aborta todo
      }
    }
    if (created.length === 0) {
      throw new AppError(409, 'SERIES_EMPTY', 'Ninguna de las semanas está libre: no se creó el turno fijo.', { skipped });
    }
    return { seriesId, created, skipped };
  });
  return result;
}

/** Cancela las semanas que todavía no pasaron y cierra la serie. Las pasadas quedan como historial. */
export async function cancelSeries(business: Business, seriesId: string, now: Date = new Date()): Promise<{ cancelled: number }> {
  return withTransaction(async (tx) => {
    const { rows } = await tx.query<{ id: string }>('SELECT id FROM booking_series WHERE id = $1 AND business_id = $2 FOR UPDATE', [seriesId, business.id]);
    if (!rows[0]) throw notFound('SERIES_NOT_FOUND', 'El turno fijo no existe');
    const { rows: future } = await tx.query<{ id: string; resource_id: string; start_at: Date }>(
      `UPDATE bookings SET status = 'CANCELLED', cancelled_at = now(), updated_at = now()
       WHERE series_id = $1 AND business_id = $2 AND status <> 'CANCELLED' AND start_at > $3
       RETURNING id, resource_id, start_at`,
      [seriesId, business.id, now],
    );
    for (const b of future) {
      await skipPendingReminders(tx, b.id, 'series_cancelled');
      await notifyWaitlist(tx, business, { bookingId: b.id, resourceId: b.resource_id, startAt: b.start_at }, now);
    }
    await tx.query('UPDATE booking_series SET cancelled_at = now() WHERE id = $1', [seriesId]);
    return { cancelled: future.length };
  });
}
