import { createHash, randomBytes } from 'node:crypto';
import { env } from '../../config/env.js';
import type { Db, Tx } from '../../shared/db.js';
import { pool, withTransaction } from '../../shared/db.js';
import { AppError, conflict, isRaceLoss, isUniqueViolation, notFound, unprocessable } from '../../shared/errors.js';
import { addDays, addHours, addMinutes, localDateOf, localWeekdayOf, parseTimeToMinutes } from '../../shared/time.js';
import type { Business } from '../business/business.repo.js';
import { generateSlots, type WorkingWindow } from '../calendar/slots.js';
import { scheduleReminders, skipPendingReminders } from '../notifications/notifications.service.js';
import { lockResource } from '../resources/resources.service.js';
import { notifyWaitlist } from '../waitlist/waitlist.service.js';

export type BookingStatus = 'PENDING' | 'CONFIRMED' | 'CANCELLED';
export type Actor = 'OWNER' | 'CUSTOMER';
export type PaymentStatus = 'NOT_REQUIRED' | 'PENDING' | 'PAID' | 'EXPIRED';

export interface BookingView {
  id: string;
  resourceId: string;
  resourceName: string;
  serviceId: string;
  serviceName: string;
  startAt: string;
  endAt: string;
  status: BookingStatus;
  source: Actor;
  customer: { name: string; email: string | null; phone: string | null };
  notes: string | null;
  createdAt: string;
  cancelledAt: string | null;
  /** Si el turno es una semana de un turno fijo (serie semanal). */
  seriesId: string | null;
  /** Seña online: NOT_REQUIRED si el servicio no la pide. La URL de pago solo va con el token. */
  payment: { status: PaymentStatus; depositCents: number; dueAt: string | null; paidAt: string | null; checkoutUrl?: string | null };
  /** Solo se expone al cliente que reservó y a quien tenga su link. */
  manageToken?: string;
}

interface BookingRow {
  id: string;
  business_id: string;
  resource_id: string;
  resource_name: string;
  service_id: string;
  service_name: string;
  start_at: Date;
  end_at: Date;
  status: BookingStatus;
  source: Actor;
  customer_name: string;
  customer_email: string | null;
  customer_phone: string | null;
  notes: string | null;
  manage_token: string;
  request_hash: string | null;
  created_at: Date;
  cancelled_at: Date | null;
  series_id: string | null;
  deposit_cents: number;
  payment_status: PaymentStatus;
  payment_due_at: Date | null;
  payment_url: string | null;
  paid_at: Date | null;
}

const BOOKING_SELECT = `
  SELECT b.*, r.name AS resource_name, s.name AS service_name
  FROM bookings b
  JOIN resources r ON r.id = b.resource_id
  JOIN services s ON s.id = b.service_id`;

function toView(r: BookingRow, opts: { withToken?: boolean } = {}): BookingView {
  return {
    id: r.id,
    resourceId: r.resource_id,
    resourceName: r.resource_name,
    serviceId: r.service_id,
    serviceName: r.service_name,
    startAt: r.start_at.toISOString(),
    endAt: r.end_at.toISOString(),
    status: r.status,
    source: r.source,
    customer: { name: r.customer_name, email: r.customer_email, phone: r.customer_phone },
    notes: r.notes,
    createdAt: r.created_at.toISOString(),
    cancelledAt: r.cancelled_at?.toISOString() ?? null,
    seriesId: r.series_id,
    payment: {
      status: r.payment_status,
      depositCents: r.deposit_cents,
      dueAt: r.payment_due_at?.toISOString() ?? null,
      paidAt: r.paid_at?.toISOString() ?? null,
      ...(opts.withToken ? { checkoutUrl: r.payment_status === 'PENDING' ? r.payment_url : null } : {}),
    },
    ...(opts.withToken ? { manageToken: r.manage_token } : {}),
  };
}

async function fetchRow(db: Db, id: string): Promise<BookingRow> {
  const { rows } = await db.query<BookingRow>(`${BOOKING_SELECT} WHERE b.id = $1`, [id]);
  if (!rows[0]) throw notFound('BOOKING_NOT_FOUND', 'El turno no existe');
  return rows[0];
}

const slotTaken = (resourceId: string, startAt: Date) =>
  conflict('SLOT_TAKEN', 'Ese horario acaba de ser reservado por otra persona. Elegí otro.', {
    resourceId,
    startAt: startAt.toISOString(),
  });

// ── Reglas de negocio de una reserva ───────────────────────────
/**
 * Valida todo lo que NO puede expresar el constraint de exclusión:
 * anticipación, horario de atención + grilla, y bloqueos del recurso.
 * (La colisión contra otros turnos la resuelve la base de datos.)
 * Debe ejecutarse con el lock del recurso tomado.
 */
async function assertBookable(
  tx: Tx,
  business: Business,
  resourceId: string,
  start: Date,
  end: Date,
  now: Date,
  actor: Actor,
): Promise<void> {
  // El dueño puede cargar turnos "para ya"; el cliente respeta la anticipación mínima y máxima.
  const lead = actor === 'OWNER' ? 0 : business.minLeadMinutes;
  if (start < addMinutes(now, lead)) {
    throw unprocessable('IN_THE_PAST', actor === 'OWNER' ? 'No se puede reservar en el pasado' : 'El horario ya pasó o no cumple la anticipación mínima');
  }
  if (actor === 'CUSTOMER' && start > addDays(now, business.maxAdvanceDays)) {
    throw unprocessable('TOO_FAR_IN_ADVANCE', `Solo se puede reservar con hasta ${business.maxAdvanceDays} días de anticipación`);
  }

  // ¿El inicio cae en la grilla de slots de ese día local (franjas + paso + duración completa)?
  const { rows } = await tx.query<{ start_time: string; end_time: string }>(
    'SELECT start_time, end_time FROM availability_rules WHERE resource_id = $1 AND weekday = $2',
    [resourceId, localWeekdayOf(start, business.timezone)],
  );
  const windows: WorkingWindow[] = rows.map((r) => ({ startMinute: parseTimeToMinutes(r.start_time), endMinute: parseTimeToMinutes(r.end_time) }));
  const grid = generateSlots({
    date: localDateOf(start, business.timezone),
    timezone: business.timezone,
    windows,
    durationMinutes: Math.round((end.getTime() - start.getTime()) / 60_000),
    stepMinutes: business.slotStepMinutes,
  });
  if (!grid.some((s) => s.startAt.getTime() === start.getTime())) {
    throw unprocessable('OUTSIDE_WORKING_HOURS', 'Ese horario está fuera del horario de atención o no coincide con la grilla de turnos');
  }

  const { rows: blocks } = await tx.query<{ reason: string | null }>(
    'SELECT reason FROM resource_blocks WHERE resource_id = $1 AND start_at < $3 AND end_at > $2 LIMIT 1',
    [resourceId, start, end],
  );
  if (blocks[0]) throw unprocessable('RESOURCE_BLOCKED', blocks[0].reason ? `Ese horario no está disponible (${blocks[0].reason})` : 'Ese horario no está disponible');
}

function assertCustomerCanChange(business: Business, startAt: Date, now: Date): void {
  if (startAt < addHours(now, business.cancelLimitHours)) {
    throw unprocessable(
      'CANCELLATION_WINDOW_CLOSED',
      `Solo se puede modificar o cancelar hasta ${business.cancelLimitHours} h antes del turno. Comunicate con el negocio.`,
    );
  }
}

// ── Crear ──────────────────────────────────────────────────────
export interface CreateBookingInput {
  resourceId: string;
  serviceId: string;
  startAt: Date;
  customer: { name: string; email?: string | null; phone?: string | null };
  notes?: string | null;
  idempotencyKey?: string | null;
  source: Actor;
}

function hashRequest(i: CreateBookingInput): string {
  return createHash('sha256')
    .update(JSON.stringify([i.resourceId, i.serviceId, i.startAt.toISOString(), i.customer.name, i.customer.email ?? null, i.customer.phone ?? null, i.notes ?? null]))
    .digest('hex');
}

/**
 * Crea un turno.
 *
 * Anti doble reserva, en tres capas:
 *  1. Lock de fila del recurso (FOR UPDATE): las escrituras sobre un mismo recurso se ordenan,
 *     así las validaciones (bloqueos, franjas) y el INSERT son atómicos entre sí.
 *  2. EXCLUDE USING gist sobre (resource_id, rango): aunque todo lo anterior fallara, la base
 *     rechaza el solapamiento (SQLSTATE 23P01) → 409 SLOT_TAKEN determinista.
 *  3. Idempotencia: Idempotency-Key + hash del payload; un reintento devuelve el mismo turno.
 */
export async function createBooking(
  business: Business,
  input: CreateBookingInput,
  now: Date = new Date(),
): Promise<{ booking: BookingView; replayed: boolean }> {
  const hash = hashRequest(input);
  try {
    return await withTransaction((tx) => insertBookingTx(tx, business, input, now, hash));
  } catch (err) {
    if (isRaceLoss(err)) throw slotTaken(input.resourceId, input.startAt);
    // Misma clave en dos recursos distintos a la vez (los locks no los ordenan): lo resuelve el índice único.
    if (input.idempotencyKey && isUniqueViolation(err, 'bookings_idempotency_uidx')) {
      const { rows } = await pool.query<BookingRow>(`${BOOKING_SELECT} WHERE b.business_id = $1 AND b.idempotency_key = $2`, [business.id, input.idempotencyKey]);
      if (rows[0]) return replay(rows[0], hash);
    }
    throw err;
  }
}

/**
 * Cuerpo de la creación, para correr DENTRO de una transacción ya abierta: lo usan la reserva
 * individual y los turnos fijos (que crean varias semanas en la misma transacción).
 */
export async function insertBookingTx(
  tx: Tx,
  business: Business,
  input: CreateBookingInput & { seriesId?: string },
  now: Date,
  hash: string = hashRequest(input),
): Promise<{ booking: BookingView; replayed: boolean }> {
  const resource = await lockResource(tx, business.id, input.resourceId);
  if (!resource.active) throw unprocessable('RESOURCE_INACTIVE', 'Ese recurso no está disponible para reservar');

  const { rows: svc } = await tx.query<{ duration_minutes: number; active: boolean; offered: boolean; deposit_cents: number }>(
    `SELECT s.duration_minutes, s.active, s.deposit_cents,
            EXISTS (SELECT 1 FROM resource_services rs WHERE rs.service_id = s.id AND rs.resource_id = $3) AS offered
     FROM services s WHERE s.id = $1 AND s.business_id = $2`,
    [input.serviceId, business.id, input.resourceId],
  );
  if (!svc[0]) throw notFound('SERVICE_NOT_FOUND', 'El servicio no existe');
  if (!svc[0].active) throw unprocessable('SERVICE_INACTIVE', 'El servicio no está disponible');
  if (!svc[0].offered) throw unprocessable('SERVICE_NOT_OFFERED', 'Ese recurso no presta el servicio elegido');

  // Idempotencia: si ya procesamos esta clave, devolvemos lo mismo (o rechazamos si el payload cambió).
  if (input.idempotencyKey) {
    const { rows } = await tx.query<BookingRow>(`${BOOKING_SELECT} WHERE b.business_id = $1 AND b.idempotency_key = $2`, [business.id, input.idempotencyKey]);
    if (rows[0]) return replay(rows[0], hash);
  }

  const endAt = addMinutes(input.startAt, svc[0].duration_minutes);
  await assertBookable(tx, business, input.resourceId, input.startAt, endAt, now, input.source);

  // Seña: si el servicio la pide y reserva el cliente, el turno queda PENDIENTE reteniendo el horario
  // hasta que llegue el pago (o se libera al vencer). El dueño que carga a mano no pasa por la seña.
  const needsDeposit = input.source === 'CUSTOMER' && svc[0].deposit_cents > 0;
  const status: BookingStatus = needsDeposit ? 'PENDING' : business.autoConfirm || input.source === 'OWNER' ? 'CONFIRMED' : 'PENDING';
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO bookings (business_id, resource_id, service_id, start_at, end_at, status, source,
                           customer_name, customer_email, customer_phone, notes, manage_token, idempotency_key, request_hash, series_id,
                           deposit_cents, payment_status, payment_due_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING id`,
    [
      business.id,
      input.resourceId,
      input.serviceId,
      input.startAt,
      endAt,
      status,
      input.source,
      input.customer.name,
      input.customer.email ?? null,
      input.customer.phone ?? null,
      input.notes ?? null,
      randomBytes(24).toString('base64url'),
      input.idempotencyKey ?? null,
      hash,
      input.seriesId ?? null,
      needsDeposit ? svc[0].deposit_cents : 0,
      needsDeposit ? 'PENDING' : 'NOT_REQUIRED',
      needsDeposit ? addMinutes(now, env.PAYMENT_HOLD_MINUTES) : null,
    ],
  );
  const row = await fetchRow(tx, rows[0]!.id);
  await scheduleReminders(tx, { id: row.id, startAt: row.start_at, email: row.customer_email, phone: row.customer_phone }, now);
  return { booking: toView(row, { withToken: true }), replayed: false };
}

function replay(row: BookingRow, hash: string): { booking: BookingView; replayed: boolean } {
  if (row.request_hash !== hash) {
    throw unprocessable('IDEMPOTENCY_KEY_REUSED', 'Esa Idempotency-Key ya se usó con otros datos. Generá una clave nueva.');
  }
  return { booking: toView(row, { withToken: true }), replayed: true };
}

// ── Confirmar ──────────────────────────────────────────────────
export async function confirmBooking(business: Business, bookingId: string, now: Date = new Date()): Promise<BookingView> {
  return withTransaction(async (tx) => {
    const row = await lockBooking(tx, business.id, bookingId);
    if (row.status === 'CANCELLED') throw unprocessable('BOOKING_CANCELLED', 'El turno está cancelado y no puede confirmarse');
    if (row.status === 'PENDING') {
      await tx.query("UPDATE bookings SET status = 'CONFIRMED', updated_at = now() WHERE id = $1", [bookingId]);
      // Los recordatorios omitidos por "no confirmado" se reactivan si todavía corresponden.
      await scheduleReminders(tx, { id: row.id, startAt: row.start_at, email: row.customer_email, phone: row.customer_phone }, now);
    }
    return toView(await fetchRow(tx, bookingId));
  });
}

// ── Cancelar ───────────────────────────────────────────────────
export async function cancelBooking(business: Business, bookingId: string, actor: Actor, now: Date = new Date()): Promise<BookingView> {
  return withTransaction(async (tx) => {
    const row = await lockBooking(tx, business.id, bookingId);
    if (row.status === 'CANCELLED') return toView(row); // idempotente
    if (actor === 'CUSTOMER') assertCustomerCanChange(business, row.start_at, now);
    await tx.query("UPDATE bookings SET status = 'CANCELLED', cancelled_at = now(), updated_at = now() WHERE id = $1", [bookingId]);
    // Libera el horario (sale del constraint por status) y apaga los recordatorios pendientes.
    await skipPendingReminders(tx, bookingId, 'booking_cancelled');
    // Se liberó un horario: se avisa a la lista de espera de ese día.
    await notifyWaitlist(tx, business, { bookingId, resourceId: row.resource_id, startAt: row.start_at }, now);
    return toView(await fetchRow(tx, bookingId));
  });
}

// ── Reprogramar ────────────────────────────────────────────────
/**
 * Mueve un turno a otro horario del MISMO recurso conservando su duración.
 * Orden de locks: recurso → turno (siempre el mismo orden evita deadlocks entre reprogramaciones).
 * El UPDATE pasa por el mismo constraint de exclusión que el INSERT: si el nuevo horario está
 * ocupado, 409 y el turno queda intacto en su horario original.
 */
export async function rescheduleBooking(
  business: Business,
  bookingId: string,
  newStart: Date,
  actor: Actor,
  now: Date = new Date(),
): Promise<BookingView> {
  let resourceId = '';
  try {
    return await withTransaction(async (tx) => {
      const { rows: pre } = await tx.query<{ resource_id: string }>('SELECT resource_id FROM bookings WHERE id = $1 AND business_id = $2', [bookingId, business.id]);
      if (!pre[0]) throw notFound('BOOKING_NOT_FOUND', 'El turno no existe');
      resourceId = pre[0].resource_id;
      await lockResource(tx, business.id, resourceId);

      const row = await lockBooking(tx, business.id, bookingId);
      if (row.status === 'CANCELLED') throw unprocessable('BOOKING_CANCELLED', 'El turno está cancelado y no puede reprogramarse');
      if (actor === 'CUSTOMER') assertCustomerCanChange(business, row.start_at, now);
      if (row.start_at.getTime() === newStart.getTime()) throw unprocessable('NOTHING_TO_CHANGE', 'El nuevo horario es igual al actual');

      const newEnd = addMinutes(newStart, (row.end_at.getTime() - row.start_at.getTime()) / 60_000);
      await assertBookable(tx, business, resourceId, newStart, newEnd, now, actor);

      await tx.query('UPDATE bookings SET start_at = $2, end_at = $3, updated_at = now() WHERE id = $1', [bookingId, newStart, newEnd]);
      await scheduleReminders(tx, { id: row.id, startAt: newStart, email: row.customer_email, phone: row.customer_phone }, now);
      // El horario viejo quedó libre.
      await notifyWaitlist(tx, business, { bookingId, resourceId, startAt: row.start_at }, now);
      return toView(await fetchRow(tx, bookingId));
    });
  } catch (err) {
    if (isRaceLoss(err)) throw slotTaken(resourceId, newStart);
    throw err;
  }
}

async function lockBooking(tx: Tx, businessId: string, bookingId: string): Promise<BookingRow> {
  const { rows } = await tx.query<{ id: string }>('SELECT id FROM bookings WHERE id = $1 AND business_id = $2 FOR UPDATE', [bookingId, businessId]);
  if (!rows[0]) throw notFound('BOOKING_NOT_FOUND', 'El turno no existe');
  return fetchRow(tx, bookingId);
}

// ── Consultas ──────────────────────────────────────────────────
export interface ListBookingsFilter {
  from?: Date;
  to?: Date;
  status?: BookingStatus;
  resourceId?: string;
  search?: string;
  includeCancelled?: boolean;
  limit?: number;
  offset?: number;
}

export async function listBookings(db: Db, business: Business, f: ListBookingsFilter = {}): Promise<{ items: BookingView[]; total: number }> {
  const where = `
    WHERE b.business_id = $1
      AND ($2::timestamptz IS NULL OR b.end_at > $2)
      AND ($3::timestamptz IS NULL OR b.start_at < $3)
      AND ($4::booking_status IS NULL OR b.status = $4)
      AND ($5::boolean OR $4::booking_status IS NOT NULL OR b.status <> 'CANCELLED')
      AND ($6::uuid IS NULL OR b.resource_id = $6)
      AND ($7::text IS NULL OR b.customer_name ILIKE $7 OR b.customer_email ILIKE $7 OR b.customer_phone ILIKE $7)`;
  const params = [
    business.id,
    f.from ?? null,
    f.to ?? null,
    f.status ?? null,
    f.includeCancelled ?? false,
    f.resourceId ?? null,
    f.search ? `%${f.search.replace(/[%_\\]/g, '\\$&')}%` : null,
  ];
  const [list, count] = await Promise.all([
    db.query<BookingRow>(`${BOOKING_SELECT} ${where} ORDER BY b.start_at, b.created_at LIMIT $8 OFFSET $9`, [...params, f.limit ?? 50, f.offset ?? 0]),
    db.query<{ n: string }>(`SELECT count(*) AS n FROM bookings b ${where}`, params),
  ]);
  return { items: list.rows.map((r) => toView(r)), total: Number(count.rows[0]!.n) };
}

export async function getBookingForBusiness(db: Db, business: Business, id: string): Promise<BookingView> {
  const row = await fetchRow(db, id);
  if (row.business_id !== business.id) throw notFound('BOOKING_NOT_FOUND', 'El turno no existe');
  return toView(row);
}

/** Resuelve el link de autogestión del cliente: token → turno + a qué negocio pertenece. */
export async function findBookingByToken(db: Db, token: string): Promise<{ booking: BookingView; businessId: string }> {
  const { rows } = await db.query<BookingRow>(`${BOOKING_SELECT} WHERE b.manage_token = $1`, [token]);
  if (!rows[0]) throw new AppError(404, 'BOOKING_NOT_FOUND', 'El turno no existe o el link es inválido');
  return { booking: toView(rows[0], { withToken: true }), businessId: rows[0].business_id };
}
