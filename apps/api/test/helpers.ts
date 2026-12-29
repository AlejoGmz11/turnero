import type { AddressInfo } from 'node:net';
import bcrypt from 'bcryptjs';
import { DateTime } from 'luxon';
import { createApp } from '../src/app.js';
import { closePool, pool } from '../src/shared/db.js';

export const TZ = 'America/Argentina/Cordoba';

// ── Fechas ─────────────────────────────────────────────────────
/** Fecha local (YYYY-MM-DD) dentro de `daysAhead` días. */
export const localDate = (daysAhead: number): string => DateTime.now().setZone(TZ).plus({ days: daysAhead }).toISODate()!;

/** Instante UTC de "HH:MM" hora local dentro de `daysAhead` días. */
export function at(daysAhead: number, hhmm: string): Date {
  const [h, m] = hhmm.split(':').map(Number);
  return DateTime.now().setZone(TZ).plus({ days: daysAhead }).set({ hour: h, minute: m, second: 0, millisecond: 0 }).toJSDate();
}

// ── Servidor real en un puerto efímero ─────────────────────────
export interface TestServer {
  baseUrl: string;
  close: () => Promise<void>;
}

export async function startServer(): Promise<TestServer> {
  const server = createApp().listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await closePool();
    },
  };
}

export interface ApiResponse {
  status: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
  headers: Headers;
}

export type Call = (method: string, path: string, opts?: { body?: unknown; token?: string; headers?: Record<string, string> }) => Promise<ApiResponse>;

export const makeCall =
  (baseUrl: string): Call =>
  async (method, path, opts = {}) => {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
        ...opts.headers,
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
  };

// ── Datos ──────────────────────────────────────────────────────
export async function resetDb(): Promise<void> {
  await pool.query('TRUNCATE businesses CASCADE');
  await pool.query('TRUNCATE rate_limit_counters');
}

export interface Fixture {
  businessId: string;
  slug: string;
  owner: { email: string; password: string };
  serviceId: string;
  resourceIds: string[];
}

let counter = 0;

/**
 * Negocio de prueba: abierto todos los días 09:00–21:00 (hora de Córdoba), grilla cada 30 min,
 * un servicio de 60 min y `resourceCount` recursos que lo prestan.
 */
export async function createFixture(
  o: { slug?: string; autoConfirm?: boolean; cancelLimitHours?: number; resourceCount?: number; durationMinutes?: number } = {},
): Promise<Fixture> {
  const n = ++counter;
  const slug = o.slug ?? `negocio-${n}-${Date.now().toString(36)}`;
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO businesses (slug, name, kind, timezone, slot_step_minutes, auto_confirm, min_lead_minutes, cancel_limit_hours)
     VALUES ($1, $2, 'test', $3, 30, $4, 30, $5) RETURNING id`,
    [slug, `Negocio ${n}`, TZ, o.autoConfirm ?? false, o.cancelLimitHours ?? 2],
  );
  const businessId = rows[0]!.id;

  const owner = { email: `owner-${slug}@test.dev`, password: 'secreto-123' };
  await pool.query('INSERT INTO users (business_id, email, password_hash, name) VALUES ($1, $2, $3, $4)', [
    businessId,
    owner.email,
    await bcrypt.hash(owner.password, 4),
    'Dueño',
  ]);

  const svc = await pool.query<{ id: string }>(
    'INSERT INTO services (business_id, name, duration_minutes, price_cents) VALUES ($1, $2, $3, 100000) RETURNING id',
    [businessId, `Turno ${o.durationMinutes ?? 60}`, o.durationMinutes ?? 60],
  );
  const serviceId = svc.rows[0]!.id;

  const resourceIds: string[] = [];
  for (let i = 1; i <= (o.resourceCount ?? 2); i++) {
    const r = await pool.query<{ id: string }>('INSERT INTO resources (business_id, name, position) VALUES ($1, $2, $3) RETURNING id', [
      businessId,
      `Recurso ${i}`,
      i,
    ]);
    const id = r.rows[0]!.id;
    resourceIds.push(id);
    await pool.query('INSERT INTO resource_services (resource_id, service_id) VALUES ($1, $2)', [id, serviceId]);
    await pool.query(
      `INSERT INTO availability_rules (resource_id, weekday, start_time, end_time)
       SELECT $1, d, '09:00', '21:00' FROM generate_series(1, 7) d`,
      [id],
    );
  }
  return { businessId, slug, owner, serviceId, resourceIds };
}

export async function loginAs(call: Call, owner: Fixture['owner']): Promise<string> {
  const res = await call('POST', '/api/auth/login', { body: owner });
  if (res.status !== 200) throw new Error(`Login falló: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.token as string;
}

export function bookingBody(f: Fixture, resourceIndex: number, startAt: Date, name = 'Cliente de prueba') {
  return {
    resourceId: f.resourceIds[resourceIndex]!,
    serviceId: f.serviceId,
    startAt: startAt.toISOString(),
    customer: { name, email: 'cliente@example.com', phone: '+5493515550000' },
  };
}

export async function countActiveBookings(resourceId: string, startAt: Date): Promise<number> {
  const { rows } = await pool.query<{ n: string }>(
    "SELECT count(*) AS n FROM bookings WHERE resource_id = $1 AND start_at = $2 AND status <> 'CANCELLED'",
    [resourceId, startAt],
  );
  return Number(rows[0]!.n);
}
