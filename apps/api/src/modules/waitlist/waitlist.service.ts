import { DateTime } from 'luxon';
import type { Db, Tx } from '../../shared/db.js';
import { conflict, notFound, unprocessable } from '../../shared/errors.js';
import type { Business } from '../business/business.repo.js';

export interface JoinWaitlistInput {
  serviceId: string;
  resourceId?: string;
  date: string;
  customer: { name: string; email?: string | null; phone?: string | null };
}

/** Anotarse en la lista de espera de un día. Una sola anotación activa por contacto, servicio y día. */
export async function joinWaitlist(db: Db, business: Business, input: JoinWaitlistInput, now: Date = new Date()): Promise<{ id: string; date: string }> {
  const today = DateTime.fromJSDate(now, { zone: business.timezone }).toISODate()!;
  const last = DateTime.fromJSDate(now, { zone: business.timezone }).plus({ days: business.maxAdvanceDays }).toISODate()!;
  if (input.date < today) throw unprocessable('IN_THE_PAST', 'Ese día ya pasó');
  if (input.date > last) throw unprocessable('TOO_FAR_IN_ADVANCE', `Solo se puede reservar con hasta ${business.maxAdvanceDays} días de anticipación`);

  const { rows: svc } = await db.query(
    `SELECT 1 FROM services s WHERE s.id = $1 AND s.business_id = $2 AND s.active
       AND ($3::uuid IS NULL OR EXISTS (SELECT 1 FROM resource_services rs JOIN resources r ON r.id = rs.resource_id
                                        WHERE rs.service_id = s.id AND rs.resource_id = $3 AND r.business_id = $2))`,
    [input.serviceId, business.id, input.resourceId ?? null],
  );
  if (!svc[0]) throw notFound('SERVICE_NOT_FOUND', 'El servicio no existe');

  const { rows: dup } = await db.query(
    `SELECT 1 FROM waitlist_entries WHERE business_id = $1 AND service_id = $2 AND date = $3 AND status = 'WAITING'
       AND (lower(customer_email) = lower($4) OR customer_phone = $5)`,
    [business.id, input.serviceId, input.date, input.customer.email ?? null, input.customer.phone ?? null],
  );
  if (dup[0]) throw conflict('ALREADY_WAITING', 'Ya estás anotado para ese día. Te avisamos apenas se libere algo.');

  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO waitlist_entries (business_id, service_id, resource_id, date, customer_name, customer_email, customer_phone)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [business.id, input.serviceId, input.resourceId ?? null, input.date, input.customer.name, input.customer.email ?? null, input.customer.phone ?? null],
  );
  return { id: rows[0]!.id, date: input.date };
}

/**
 * Se liberó el horario de `bookingId` (cancelación o reprogramación): se encola un aviso para cada
 * anotado de ese día cuyo servicio lo pueda prestar ese recurso. Corre en la MISMA transacción que la
 * cancelación: si la cancelación se deshace, los avisos también.
 *
 * Se avisa a todos a la vez y gana quien reserve primero; no hace falta "reservarle" el lugar a nadie
 * porque la reserva pasa por el mismo control de doble reserva de siempre.
 */
export async function notifyWaitlist(tx: Tx, business: Business, freed: { bookingId: string; resourceId: string; startAt: Date }, now: Date = new Date()): Promise<number> {
  if (freed.startAt <= now) return 0; // un horario que ya pasó no le sirve a nadie
  const date = DateTime.fromJSDate(freed.startAt, { zone: business.timezone }).toISODate()!;
  const { rows } = await tx.query<{ id: string; customer_email: string | null; customer_phone: string | null }>(
    `UPDATE waitlist_entries w SET status = 'NOTIFIED', notified_at = now()
     WHERE w.business_id = $1 AND w.date = $2 AND w.status = 'WAITING'
       AND (w.resource_id IS NULL OR w.resource_id = $3)
       AND EXISTS (SELECT 1 FROM resource_services rs WHERE rs.resource_id = $3 AND rs.service_id = w.service_id)
     RETURNING w.id, w.customer_email, w.customer_phone`,
    [business.id, date, freed.resourceId],
  );
  for (const e of rows) {
    const channels = [...(e.customer_email ? ['EMAIL'] : []), ...(e.customer_phone ? ['WHATSAPP'] : [])];
    for (const channel of channels) {
      await tx.query(
        `INSERT INTO notification_jobs (booking_id, waitlist_entry_id, channel, kind, scheduled_for, next_attempt_at)
         VALUES ($1, $2, $3, 'WAITLIST_OPENING', $4, $4) ON CONFLICT DO NOTHING`,
        [freed.bookingId, e.id, channel, now],
      );
    }
  }
  return rows.length;
}
