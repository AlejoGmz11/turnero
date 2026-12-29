import type { Db, Tx } from '../../shared/db.js';
import { pool } from '../../shared/db.js';
import { notFound, unprocessable } from '../../shared/errors.js';
import { addMinutes } from '../../shared/time.js';
import type { Channel, NotificationKind, ReminderKind } from './provider.js';

export type NotificationStatus = 'PENDING' | 'SENT' | 'FAILED' | 'SKIPPED';

/** Cuántos minutos antes del turno corresponde cada recordatorio. */
export const REMINDER_OFFSETS: Record<ReminderKind, number> = {
  REMINDER_24H: 24 * 60,
  REMINDER_2H: 2 * 60,
};

export interface BookingForReminders {
  id: string;
  startAt: Date;
  email: string | null;
  phone: string | null;
}

/**
 * Agenda (o reagenda) los recordatorios de un turno: 24 h y 2 h antes, por cada canal con dato de contacto
 * (email → EMAIL, teléfono → WHATSAPP). Es idempotente gracias a UNIQUE (booking_id, channel, kind):
 *  - si el horario cambió (reprogramación) el job vuelve a PENDING con la nueva fecha, aunque ya estuviera SENT;
 *  - si el horario es el mismo, no toca lo existente (confirmar dos veces no reenvía nada);
 *  - si la ventana ya pasó (turno cercano) no se crea, y un job pendiente viejo queda SKIPPED.
 * Corre dentro de la misma transacción que el cambio del turno, así nunca quedan desfasados.
 */
export async function scheduleReminders(tx: Tx, booking: BookingForReminders, now: Date): Promise<void> {
  const channels: Channel[] = [];
  if (booking.email) channels.push('EMAIL');
  if (booking.phone) channels.push('WHATSAPP');

  for (const channel of channels) {
    for (const kind of Object.keys(REMINDER_OFFSETS) as ReminderKind[]) {
      const scheduledFor = addMinutes(booking.startAt, -REMINDER_OFFSETS[kind]);
      if (scheduledFor <= now) {
        await tx.query(
          `UPDATE notification_jobs SET status = 'SKIPPED', skip_reason = 'window_passed', updated_at = now()
           WHERE booking_id = $1 AND channel = $2 AND kind = $3 AND status IN ('PENDING', 'FAILED') AND waitlist_entry_id IS NULL`,
          [booking.id, channel, kind],
        );
        continue;
      }
      await tx.query(
        `INSERT INTO notification_jobs (booking_id, channel, kind, scheduled_for, next_attempt_at)
         VALUES ($1, $2, $3, $4, $4)
         ON CONFLICT (booking_id, channel, kind) WHERE waitlist_entry_id IS NULL DO UPDATE SET
           scheduled_for = EXCLUDED.scheduled_for,
           next_attempt_at = EXCLUDED.next_attempt_at,
           status = 'PENDING', attempts = 0, last_error = NULL, skip_reason = NULL,
           sent_at = NULL, provider_message_id = NULL, updated_at = now()
         WHERE notification_jobs.scheduled_for IS DISTINCT FROM EXCLUDED.scheduled_for
            OR notification_jobs.status = 'SKIPPED'`,
        [booking.id, channel, kind, scheduledFor],
      );
    }
  }
}

/** Marca como SKIPPED los recordatorios que todavía no salieron (turno cancelado, etc.). */
export async function skipPendingReminders(tx: Tx, bookingId: string, reason: string): Promise<void> {
  await tx.query(
    `UPDATE notification_jobs SET status = 'SKIPPED', skip_reason = $2, updated_at = now()
     WHERE booking_id = $1 AND status IN ('PENDING', 'FAILED') AND waitlist_entry_id IS NULL`,
    [bookingId, reason],
  );
}

// ── Consulta para el panel ─────────────────────────────────────
export interface NotificationView {
  id: string;
  bookingId: string;
  channel: Channel;
  kind: NotificationKind;
  status: NotificationStatus;
  scheduledFor: string;
  nextAttemptAt: string;
  attempts: number;
  lastError: string | null;
  skipReason: string | null;
  sentAt: string | null;
  customerName: string;
  bookingStartAt: string;
}

interface NotificationRow {
  id: string;
  booking_id: string;
  channel: Channel;
  kind: NotificationKind;
  status: NotificationStatus;
  scheduled_for: Date;
  next_attempt_at: Date;
  attempts: number;
  last_error: string | null;
  skip_reason: string | null;
  sent_at: Date | null;
  customer_name: string;
  booking_start: Date;
}

export async function listNotifications(
  db: Db,
  businessId: string,
  f: { status?: NotificationStatus; bookingId?: string; limit?: number },
): Promise<NotificationView[]> {
  const { rows } = await db.query<NotificationRow>(
    `SELECT j.id, j.booking_id, j.channel, j.kind, j.status, j.scheduled_for, j.next_attempt_at, j.attempts,
            j.last_error, j.skip_reason, j.sent_at, COALESCE(w.customer_name, b.customer_name) AS customer_name, b.start_at AS booking_start
     FROM notification_jobs j JOIN bookings b ON b.id = j.booking_id
     LEFT JOIN waitlist_entries w ON w.id = j.waitlist_entry_id
     WHERE b.business_id = $1
       AND ($2::notification_status IS NULL OR j.status = $2)
       AND ($3::uuid IS NULL OR j.booking_id = $3)
     ORDER BY j.scheduled_for DESC LIMIT $4`,
    [businessId, f.status ?? null, f.bookingId ?? null, f.limit ?? 100],
  );
  return rows.map((r) => ({
    id: r.id,
    bookingId: r.booking_id,
    channel: r.channel,
    kind: r.kind,
    status: r.status,
    scheduledFor: r.scheduled_for.toISOString(),
    nextAttemptAt: r.next_attempt_at.toISOString(),
    attempts: r.attempts,
    lastError: r.last_error,
    skipReason: r.skip_reason,
    sentAt: r.sent_at?.toISOString() ?? null,
    customerName: r.customer_name,
    bookingStartAt: r.booking_start.toISOString(),
  }));
}

/** Reintento manual de un job FAILED: resetea intentos y lo deja listo para el próximo ciclo del worker. */
export async function retryNotification(businessId: string, id: string): Promise<void> {
  const { rows } = await pool.query<{ status: NotificationStatus }>(
    `SELECT j.status FROM notification_jobs j JOIN bookings b ON b.id = j.booking_id WHERE j.id = $1 AND b.business_id = $2`,
    [id, businessId],
  );
  if (!rows[0]) throw notFound('NOTIFICATION_NOT_FOUND', 'La notificación no existe');
  if (rows[0].status !== 'FAILED') throw unprocessable('NOT_RETRYABLE', 'Solo se pueden reintentar notificaciones en estado FAILED');
  await pool.query(`UPDATE notification_jobs SET status = 'PENDING', attempts = 0, next_attempt_at = now(), updated_at = now() WHERE id = $1`, [id]);
}
