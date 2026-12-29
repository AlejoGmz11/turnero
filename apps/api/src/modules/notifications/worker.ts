import { env } from '../../config/env.js';
import { withTransaction } from '../../shared/db.js';
import { logger } from '../../shared/logger.js';
import { addMinutes } from '../../shared/time.js';
import type { Channel, NotificationKind, OutgoingMessage, ProviderRegistry, ReminderKind } from './provider.js';
import { getProviders } from './registry.js';
import { buildReminder, buildWaitlistOpening } from './templates.js';
import { expireUnpaid } from '../payments/payments.service.js';

export interface WorkerSummary {
  sent: number;
  failed: number;
  skipped: number;
}

interface DueJob {
  id: string;
  channel: Channel;
  kind: NotificationKind;
  attempts: number;
  booking_status: 'PENDING' | 'CONFIRMED' | 'CANCELLED';
  start_at: Date;
  customer_name: string;
  customer_email: string | null;
  customer_phone: string | null;
  manage_token: string;
  resource_name: string;
  service_name: string;
  business_name: string;
  timezone: string;
  business_slug: string;
  // Solo en avisos de lista de espera:
  waitlist_status: 'WAITING' | 'NOTIFIED' | 'CANCELLED' | null;
  w_name: string | null;
  w_email: string | null;
  w_phone: string | null;
  w_date: string | null;
  w_service_name: string | null;
}

type Outcome = 'none' | 'sent' | 'failed' | 'skipped';

/** Espera exponencial entre reintentos: 2 min, 4 min, 8 min… (tope 1 h). */
export const backoffMinutes = (attemptsDone: number): number => Math.min(2 ** attemptsDone, 60);

/**
 * Procesa los recordatorios vencidos. Se puede llamar desde un setInterval, un cron externo
 * o un endpoint: es seguro correrlo en varias instancias a la vez porque cada job se toma con
 * `FOR UPDATE SKIP LOCKED` (una réplica nunca espera ni duplica el envío de otra).
 *
 * Máquina de estados de un job:
 *   PENDING ──envío ok──────────────▶ SENT
 *   PENDING ──falla, quedan intentos─▶ FAILED (next_attempt_at = ahora + backoff) ──▶ se vuelve a tomar
 *   FAILED  ──falla y se agotan──────▶ FAILED definitivo (attempts = max; reintento manual desde el panel)
 *   PENDING/FAILED ──turno cancelado, no confirmado, ya empezó, sin contacto──▶ SKIPPED
 */
export async function processDueNotifications(
  opts: { now?: Date; providers?: ProviderRegistry; maxAttempts?: number; batchSize?: number; businessId?: string } = {},
): Promise<WorkerSummary> {
  const now = opts.now ?? new Date();
  const providers = opts.providers ?? getProviders();
  const maxAttempts = opts.maxAttempts ?? env.NOTIFICATION_MAX_ATTEMPTS;
  const summary: WorkerSummary = { sent: 0, failed: 0, skipped: 0 };

  for (let i = 0; i < (opts.batchSize ?? 100); i++) {
    const outcome = await processOne(now, providers, maxAttempts, opts.businessId);
    if (outcome === 'none') break;
    summary[outcome] += 1;
  }
  return summary;
}

async function processOne(now: Date, providers: ProviderRegistry, maxAttempts: number, businessId?: string): Promise<Outcome> {
  // Una transacción por job: el lock de fila dura lo que dura el envío. Con volumen alto
  // convendría un estado PROCESSING + lease; para un negocio chico esto es más simple y seguro.
  return withTransaction(async (tx): Promise<Outcome> => {
    const { rows } = await tx.query<DueJob>(
      `SELECT j.id, j.channel, j.kind, j.attempts,
              b.status AS booking_status, b.start_at, b.customer_name, b.customer_email, b.customer_phone, b.manage_token,
              r.name AS resource_name, s.name AS service_name, biz.name AS business_name, biz.timezone, biz.slug AS business_slug,
              w.status AS waitlist_status, w.customer_name AS w_name, w.customer_email AS w_email, w.customer_phone AS w_phone,
              w.date::text AS w_date, ws.name AS w_service_name
       FROM notification_jobs j
       JOIN bookings b ON b.id = j.booking_id
       JOIN resources r ON r.id = b.resource_id
       JOIN services s ON s.id = b.service_id
       JOIN businesses biz ON biz.id = b.business_id
       LEFT JOIN waitlist_entries w ON w.id = j.waitlist_entry_id
       LEFT JOIN services ws ON ws.id = w.service_id
       WHERE j.status IN ('PENDING', 'FAILED') AND j.attempts < $2 AND j.next_attempt_at <= $1
         AND ($3::uuid IS NULL OR b.business_id = $3)
       ORDER BY j.next_attempt_at
       LIMIT 1
       FOR UPDATE OF j SKIP LOCKED`,
      [now, maxAttempts, businessId ?? null],
    );
    const job = rows[0];
    if (!job) return 'none';

    const skip = async (reason: string): Promise<Outcome> => {
      await tx.query(`UPDATE notification_jobs SET status = 'SKIPPED', skip_reason = $2, updated_at = now() WHERE id = $1`, [job.id, reason]);
      return 'skipped';
    };

    // Aviso de lista de espera: el turno de referencia está CANCELADO a propósito (es el que se liberó).
    if (job.kind === 'WAITLIST_OPENING') {
      if (job.waitlist_status !== 'NOTIFIED') return skip('waitlist_cancelled');
      if (job.start_at <= now) return skip('opening_passed');
      const to = job.channel === 'EMAIL' ? job.w_email : job.w_phone;
      if (!to) return skip('no_contact');
      return send(
        buildWaitlistOpening({
          channel: job.channel,
          to,
          customerName: job.w_name!,
          businessName: job.business_name,
          serviceName: job.w_service_name!,
          startAt: job.start_at,
          timezone: job.timezone,
          bookUrl: `${env.PUBLIC_WEB_URL}/b/${job.business_slug}?date=${job.w_date}`,
        }),
      );
    }

    if (job.booking_status === 'CANCELLED') return skip('booking_cancelled');
    if (job.booking_status === 'PENDING') return skip('booking_not_confirmed');
    if (job.start_at <= now) return skip('booking_started');

    const to = job.channel === 'EMAIL' ? job.customer_email : job.customer_phone;
    if (!to) return skip('no_contact');

    return send(buildReminder({
      kind: job.kind as ReminderKind,
      channel: job.channel,
      to,
      customerName: job.customer_name,
      businessName: job.business_name,
      resourceName: job.resource_name,
      serviceName: job.service_name,
      startAt: job.start_at,
      timezone: job.timezone,
      manageUrl: `${env.PUBLIC_WEB_URL}/manage/${job.manage_token}`,
    }));

    /** Envía y registra el resultado (SENT, o FAILED con backoff). */
    async function send(message: OutgoingMessage): Promise<Outcome> {
      const attempts = job.attempts + 1;
      try {
        const { providerMessageId } = await providers[job.channel].send(message);
        await tx.query(
          `UPDATE notification_jobs
           SET status = 'SENT', attempts = $2, sent_at = now(), provider_message_id = $3, last_error = NULL, updated_at = now()
           WHERE id = $1`,
          [job.id, attempts, providerMessageId],
        );
        return 'sent';
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        await tx.query(
          `UPDATE notification_jobs
           SET status = 'FAILED', attempts = $2, last_error = $3, next_attempt_at = $4, updated_at = now()
           WHERE id = $1`,
          [job.id, attempts, message.slice(0, 500), addMinutes(now, backoffMinutes(attempts))],
        );
        logger.warn('Falló el envío de una notificación', { jobId: job.id, attempts, maxAttempts, error: message });
        return 'failed';
      }
    }
  });
}

/** Arranca el worker periódico dentro del proceso. Devuelve una función para detenerlo. */
export function startWorker(intervalMs: number = env.WORKER_INTERVAL_MS): () => void {
  let running = false;
  const tick = async () => {
    if (running) return; // no solapar ciclos si uno tarda más que el intervalo
    running = true;
    try {
      // Primero se liberan los horarios con seña vencida (eso puede encolar avisos de lista de espera).
      const expired = await expireUnpaid();
      if (expired) logger.info('Reservas con seña vencida liberadas', { expired });
      const s = await processDueNotifications();
      if (s.sent || s.failed || s.skipped) logger.info('Worker de recordatorios', { ...s });
    } catch (err) {
      logger.error('El worker de recordatorios falló', { err });
    } finally {
      running = false;
    }
  };
  const timer = setInterval(tick, intervalMs);
  void tick();
  return () => clearInterval(timer);
}
