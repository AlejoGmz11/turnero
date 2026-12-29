import type { Db, Tx } from '../../shared/db.js';
import { withTransaction, pool } from '../../shared/db.js';
import { conflict, notFound, unprocessable } from '../../shared/errors.js';
import { formatMinutes, parseTimeToMinutes } from '../../shared/time.js';

// ── Tipos de dominio ───────────────────────────────────────────
export interface Resource {
  id: string;
  name: string;
  description: string | null;
  active: boolean;
  position: number;
  serviceIds: string[];
}

export interface Service {
  id: string;
  name: string;
  durationMinutes: number;
  priceCents: number;
  depositCents: number;
  active: boolean;
  resourceIds: string[];
}

export interface AvailabilityRule {
  weekday: number; // 1 = lunes … 7 = domingo
  start: string; // "HH:MM" hora local del negocio
  end: string; // "HH:MM", admite "24:00"
}

export interface Block {
  id: string;
  resourceId: string;
  resourceName: string;
  startAt: string;
  endAt: string;
  reason: string | null;
}

// ── Lock de recurso ────────────────────────────────────────────
/**
 * Toma un lock de fila (SELECT … FOR UPDATE) sobre el recurso, validando que pertenece al negocio.
 * Serializa a quien escribe sobre ESE recurso (crear/reprogramar turnos, crear bloqueos), de modo que
 * la validación "¿hay un bloqueo?" y el INSERT no puedan intercalarse con un bloqueo concurrente.
 * Las reservas de recursos distintos no se bloquean entre sí. El constraint de exclusión sigue siendo
 * la garantía final entre turnos; este lock cubre lo que un constraint no puede (bloqueos viven en otra tabla).
 */
export async function lockResource(tx: Tx, businessId: string, resourceId: string): Promise<{ id: string; name: string; active: boolean }> {
  const { rows } = await tx.query<{ id: string; name: string; active: boolean }>(
    'SELECT id, name, active FROM resources WHERE id = $1 AND business_id = $2 FOR UPDATE',
    [resourceId, businessId],
  );
  if (!rows[0]) throw notFound('RESOURCE_NOT_FOUND', 'El recurso no existe');
  return rows[0];
}

// ── Recursos ───────────────────────────────────────────────────
interface ResourceRow {
  id: string;
  name: string;
  description: string | null;
  active: boolean;
  position: number;
  service_ids: string[];
}

const RESOURCE_SELECT = `
  SELECT r.id, r.name, r.description, r.active, r.position,
         COALESCE(array_agg(rs.service_id) FILTER (WHERE rs.service_id IS NOT NULL), '{}') AS service_ids
  FROM resources r
  LEFT JOIN resource_services rs ON rs.resource_id = r.id`;

const toResource = (r: ResourceRow): Resource => ({
  id: r.id,
  name: r.name,
  description: r.description,
  active: r.active,
  position: r.position,
  serviceIds: r.service_ids,
});

export async function listResources(db: Db, businessId: string, opts: { onlyActive?: boolean } = {}): Promise<Resource[]> {
  const { rows } = await db.query<ResourceRow>(
    `${RESOURCE_SELECT}
     WHERE r.business_id = $1 ${opts.onlyActive ? 'AND r.active' : ''}
     GROUP BY r.id ORDER BY r.position, r.name`,
    [businessId],
  );
  return rows.map(toResource);
}

async function getResource(db: Db, businessId: string, id: string): Promise<Resource> {
  const { rows } = await db.query<ResourceRow>(`${RESOURCE_SELECT} WHERE r.id = $1 AND r.business_id = $2 GROUP BY r.id`, [id, businessId]);
  if (!rows[0]) throw notFound('RESOURCE_NOT_FOUND', 'El recurso no existe');
  return toResource(rows[0]);
}

async function assertServicesBelong(tx: Tx, businessId: string, serviceIds: string[]): Promise<void> {
  if (serviceIds.length === 0) return;
  const { rows } = await tx.query<{ n: string }>('SELECT count(*) AS n FROM services WHERE business_id = $1 AND id = ANY($2::uuid[])', [
    businessId,
    serviceIds,
  ]);
  if (Number(rows[0]!.n) !== new Set(serviceIds).size) {
    throw unprocessable('SERVICE_NOT_FOUND', 'Alguno de los servicios indicados no existe en este negocio');
  }
}

async function setResourceServices(tx: Tx, resourceId: string, serviceIds: string[]): Promise<void> {
  await tx.query('DELETE FROM resource_services WHERE resource_id = $1', [resourceId]);
  if (serviceIds.length > 0) {
    await tx.query('INSERT INTO resource_services (resource_id, service_id) SELECT $1, unnest($2::uuid[])', [resourceId, serviceIds]);
  }
}

export async function createResource(
  businessId: string,
  input: { name: string; description?: string | null; serviceIds: string[] },
): Promise<Resource> {
  return withTransaction(async (tx) => {
    await assertServicesBelong(tx, businessId, input.serviceIds);
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO resources (business_id, name, description, position)
       VALUES ($1, $2, $3, COALESCE((SELECT max(position) + 1 FROM resources WHERE business_id = $1), 0))
       RETURNING id`,
      [businessId, input.name, input.description ?? null],
    );
    const id = rows[0]!.id;
    await setResourceServices(tx, id, input.serviceIds);
    return getResource(tx, businessId, id);
  });
}

export async function updateResource(
  businessId: string,
  id: string,
  patch: { name?: string; description?: string | null; active?: boolean; serviceIds?: string[] },
): Promise<Resource> {
  return withTransaction(async (tx) => {
    await lockResource(tx, businessId, id);
    if (patch.serviceIds) await assertServicesBelong(tx, businessId, patch.serviceIds);
    await tx.query(
      `UPDATE resources SET
         name = COALESCE($3, name),
         description = CASE WHEN $4::boolean THEN $5 ELSE description END,
         active = COALESCE($6, active)
       WHERE id = $1 AND business_id = $2`,
      [id, businessId, patch.name ?? null, patch.description !== undefined, patch.description ?? null, patch.active ?? null],
    );
    if (patch.serviceIds) await setResourceServices(tx, id, patch.serviceIds);
    return getResource(tx, businessId, id);
  });
}

// ── Servicios ──────────────────────────────────────────────────
interface ServiceRow {
  id: string;
  name: string;
  duration_minutes: number;
  price_cents: number;
  deposit_cents: number;
  active: boolean;
  resource_ids: string[];
}

const SERVICE_SELECT = `
  SELECT s.id, s.name, s.duration_minutes, s.price_cents, s.deposit_cents, s.active,
         COALESCE(array_agg(rs.resource_id) FILTER (WHERE rs.resource_id IS NOT NULL), '{}') AS resource_ids
  FROM services s
  LEFT JOIN resource_services rs ON rs.service_id = s.id`;

const toService = (r: ServiceRow): Service => ({
  id: r.id,
  name: r.name,
  durationMinutes: r.duration_minutes,
  priceCents: r.price_cents,
  depositCents: r.deposit_cents,
  active: r.active,
  resourceIds: r.resource_ids,
});

export async function listServices(db: Db, businessId: string, opts: { onlyActive?: boolean } = {}): Promise<Service[]> {
  const { rows } = await db.query<ServiceRow>(
    `${SERVICE_SELECT} WHERE s.business_id = $1 ${opts.onlyActive ? 'AND s.active' : ''} GROUP BY s.id ORDER BY s.duration_minutes, s.name`,
    [businessId],
  );
  return rows.map(toService);
}

export async function createService(
  businessId: string,
  input: { name: string; durationMinutes: number; priceCents: number; depositCents?: number },
): Promise<Service> {
  const { rows } = await pool.query<{ id: string }>(
    'INSERT INTO services (business_id, name, duration_minutes, price_cents, deposit_cents) VALUES ($1, $2, $3, $4, $5) RETURNING id',
    [businessId, input.name, input.durationMinutes, input.priceCents, input.depositCents ?? 0],
  );
  return getService(pool, businessId, rows[0]!.id);
}

export async function getService(db: Db, businessId: string, id: string): Promise<Service> {
  const { rows } = await db.query<ServiceRow>(`${SERVICE_SELECT} WHERE s.id = $1 AND s.business_id = $2 GROUP BY s.id`, [id, businessId]);
  if (!rows[0]) throw notFound('SERVICE_NOT_FOUND', 'El servicio no existe');
  return toService(rows[0]);
}

export async function updateService(
  businessId: string,
  id: string,
  patch: { name?: string; durationMinutes?: number; priceCents?: number; depositCents?: number; active?: boolean },
): Promise<Service> {
  const { rowCount } = await pool.query(
    `UPDATE services SET
       name = COALESCE($3, name),
       duration_minutes = COALESCE($4, duration_minutes),
       price_cents = COALESCE($5, price_cents),
       active = COALESCE($6, active),
       deposit_cents = COALESCE($7, deposit_cents)
     WHERE id = $1 AND business_id = $2`,
    [id, businessId, patch.name ?? null, patch.durationMinutes ?? null, patch.priceCents ?? null, patch.active ?? null, patch.depositCents ?? null],
  );
  if (!rowCount) throw notFound('SERVICE_NOT_FOUND', 'El servicio no existe');
  return getService(pool, businessId, id);
}

// ── Franjas de atención ────────────────────────────────────────
export async function getAvailabilityRules(db: Db, businessId: string, resourceId: string): Promise<AvailabilityRule[]> {
  await getResource(db, businessId, resourceId);
  const { rows } = await db.query<{ weekday: number; start_time: string; end_time: string }>(
    'SELECT weekday, start_time, end_time FROM availability_rules WHERE resource_id = $1 ORDER BY weekday, start_time',
    [resourceId],
  );
  return rows.map((r) => ({
    weekday: r.weekday,
    start: formatMinutes(parseTimeToMinutes(r.start_time)),
    end: formatMinutes(parseTimeToMinutes(r.end_time)),
  }));
}

/** Reemplaza TODAS las franjas del recurso. Rechaza franjas solapadas del mismo día. */
export async function replaceAvailabilityRules(businessId: string, resourceId: string, rules: AvailabilityRule[]): Promise<AvailabilityRule[]> {
  const byDay = new Map<number, { s: number; e: number }[]>();
  for (const r of rules) {
    const s = parseTimeToMinutes(r.start);
    const e = parseTimeToMinutes(r.end);
    if (e <= s) throw unprocessable('INVALID_RULE', `La franja ${r.start}–${r.end} termina antes de empezar`);
    const list = byDay.get(r.weekday) ?? [];
    if (list.some((o) => s < o.e && e > o.s)) {
      throw unprocessable('OVERLAPPING_RULES', `Hay franjas superpuestas el día ${r.weekday}`);
    }
    list.push({ s, e });
    byDay.set(r.weekday, list);
  }
  await withTransaction(async (tx) => {
    await lockResource(tx, businessId, resourceId);
    await tx.query('DELETE FROM availability_rules WHERE resource_id = $1', [resourceId]);
    for (const r of rules) {
      await tx.query('INSERT INTO availability_rules (resource_id, weekday, start_time, end_time) VALUES ($1, $2, $3, $4)', [
        resourceId,
        r.weekday,
        r.start,
        r.end,
      ]);
    }
  });
  return getAvailabilityRules(pool, businessId, resourceId);
}

// ── Bloqueos ───────────────────────────────────────────────────
interface BlockRow {
  id: string;
  resource_id: string;
  resource_name: string;
  start_at: Date;
  end_at: Date;
  reason: string | null;
}

const toBlock = (r: BlockRow): Block => ({
  id: r.id,
  resourceId: r.resource_id,
  resourceName: r.resource_name,
  startAt: r.start_at.toISOString(),
  endAt: r.end_at.toISOString(),
  reason: r.reason,
});

export async function listBlocks(
  db: Db,
  businessId: string,
  filter: { resourceId?: string; from?: Date; to?: Date } = {},
): Promise<Block[]> {
  const { rows } = await db.query<BlockRow>(
    `SELECT b.id, b.resource_id, r.name AS resource_name, b.start_at, b.end_at, b.reason
     FROM resource_blocks b JOIN resources r ON r.id = b.resource_id
     WHERE r.business_id = $1
       AND ($2::uuid IS NULL OR b.resource_id = $2)
       AND ($3::timestamptz IS NULL OR b.end_at > $3)
       AND ($4::timestamptz IS NULL OR b.start_at < $4)
     ORDER BY b.start_at`,
    [businessId, filter.resourceId ?? null, filter.from ?? null, filter.to ?? null],
  );
  return rows.map(toBlock);
}

export async function createBlock(
  businessId: string,
  input: { resourceId: string; startAt: Date; endAt: Date; reason?: string | null },
): Promise<Block> {
  if (input.endAt <= input.startAt) throw unprocessable('INVALID_RANGE', 'El fin del bloqueo debe ser posterior al inicio');
  return withTransaction(async (tx) => {
    await lockResource(tx, businessId, input.resourceId);
    // No se puede bloquear encima de turnos vigentes: primero hay que reprogramarlos o cancelarlos.
    const { rows: clashes } = await tx.query<{ id: string; start_at: Date; customer_name: string }>(
      `SELECT id, start_at, customer_name FROM bookings
       WHERE resource_id = $1 AND status <> 'CANCELLED' AND start_at < $3 AND end_at > $2
       ORDER BY start_at`,
      [input.resourceId, input.startAt, input.endAt],
    );
    if (clashes.length > 0) {
      throw conflict('BLOCK_OVERLAPS_BOOKINGS', `El bloqueo pisa ${clashes.length} turno(s) vigente(s). Reprogramalos o cancelalos primero.`, {
        bookings: clashes.map((c) => ({ id: c.id, startAt: c.start_at.toISOString(), customerName: c.customer_name })),
      });
    }
    const { rows } = await tx.query<{ id: string }>(
      'INSERT INTO resource_blocks (resource_id, start_at, end_at, reason) VALUES ($1, $2, $3, $4) RETURNING id',
      [input.resourceId, input.startAt, input.endAt, input.reason ?? null],
    );
    const [block] = await listBlocksById(tx, businessId, rows[0]!.id);
    return block!;
  });
}

async function listBlocksById(db: Db, businessId: string, id: string): Promise<Block[]> {
  const { rows } = await db.query<BlockRow>(
    `SELECT b.id, b.resource_id, r.name AS resource_name, b.start_at, b.end_at, b.reason
     FROM resource_blocks b JOIN resources r ON r.id = b.resource_id
     WHERE r.business_id = $1 AND b.id = $2`,
    [businessId, id],
  );
  return rows.map(toBlock);
}

export async function deleteBlock(businessId: string, id: string): Promise<void> {
  const { rowCount } = await pool.query(
    'DELETE FROM resource_blocks b USING resources r WHERE b.id = $1 AND r.id = b.resource_id AND r.business_id = $2',
    [id, businessId],
  );
  if (!rowCount) throw notFound('BLOCK_NOT_FOUND', 'El bloqueo no existe');
}
