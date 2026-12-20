import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import pg from 'pg';
import { pool } from '../../src/shared/db.js';
import { at, bookingBody, countActiveBookings, createFixture, localDate, loginAs, makeCall, resetDb, startServer, type Call, type Fixture, type TestServer } from '../helpers.js';

/**
 * Pruebas de concurrencia REALES: peticiones HTTP simultáneas contra la API y un PostgreSQL de verdad.
 * Lo que se demuestra: sea cual sea el intercalado, nunca hay dos turnos activos solapados sobre un
 * recurso, el perdedor recibe un 409 determinista y la base queda consistente.
 */

let server: TestServer;
let call: Call;
let f: Fixture;
let token: string;

beforeAll(async () => {
  server = await startServer();
  call = makeCall(server.baseUrl);
});
afterAll(() => server.close());
beforeEach(async () => {
  await resetDb();
  f = await createFixture({ autoConfirm: true });
  token = await loginAs(call, f.owner);
});

const book = (resourceIndex: number, start: Date, name: string, extraHeaders?: Record<string, string>) =>
  call('POST', `/api/public/${f.slug}/bookings`, { body: bookingBody(f, resourceIndex, start, name), headers: extraHeaders });

const countByStatus = (results: { status: number }[]) =>
  results.reduce<Record<number, number>>((acc, r) => ({ ...acc, [r.status]: (acc[r.status] ?? 0) + 1 }), {});

/** Invariante global: ningún par de turnos activos del mismo recurso se solapa. */
async function assertNoOverlaps(): Promise<void> {
  const { rows } = await pool.query(
    `SELECT a.id FROM bookings a JOIN bookings b
       ON a.resource_id = b.resource_id AND a.id < b.id AND a.status <> 'CANCELLED' AND b.status <> 'CANCELLED'
      AND a.start_at < b.end_at AND a.end_at > b.start_at`,
  );
  expect(rows).toEqual([]);
}

describe('carrera por el mismo slot', () => {
  it('20 peticiones simultáneas al mismo horario: una sola reserva prospera, 19 reciben 409', async () => {
    const start = at(5, '20:00');
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) => book(0, start, `Cliente ${i}`)));

    expect(countByStatus(results)).toEqual({ 201: 1, 409: 19 });
    for (const loser of results.filter((r) => r.status === 409)) {
      expect(loser.body.error.code).toBe('SLOT_TAKEN');
      expect(loser.body.error.details).toMatchObject({ resourceId: f.resourceIds[0], startAt: start.toISOString() });
    }
    expect(await countActiveBookings(f.resourceIds[0]!, start)).toBe(1);
    await assertNoOverlaps();

    // El 409 es determinista: reintentar sigue dando 409 y la disponibilidad ya no ofrece ese slot,
    // que es lo que le permite al frontend refrescar los horarios al instante.
    expect((await book(0, start, 'Tarde')).status).toBe(409);
    const date = localDate(5);
    const av = await call('GET', `/api/public/${f.slug}/availability?serviceId=${f.serviceId}&date=${date}`);
    const offered = av.body.resources[0].slots.map((s: { startAt: string }) => s.startAt);
    expect(offered).not.toContain(start.toISOString());
  });

  it('turnos que se pisan parcialmente (10:00 vs 10:30 vs 11:00-): solo prospera un grupo consistente', async () => {
    // 09:30–10:30, 10:00–11:00, 10:30–11:30 y 11:00–12:00: los consecutivos se pisan entre sí.
    const starts = ['09:30', '10:00', '10:30', '11:00'].map((t) => at(5, t));
    const results = await Promise.all(starts.flatMap((s, i) => [0, 1, 2].map((k) => book(0, s, `C${i}-${k}`))));
    const winners = results.filter((r) => r.status === 201);
    expect(results.every((r) => r.status === 201 || r.status === 409)).toBe(true);
    expect(winners.length).toBeGreaterThanOrEqual(1);
    expect(winners.length).toBeLessThanOrEqual(2); // como máximo 09:30+11:00 (los dos extremos no se pisan)
    await assertNoOverlaps();
  });

  it('11 slots distintos del mismo recurso en paralelo: todos prosperan (el lock no pierde ni rechaza de más)', async () => {
    const times = Array.from({ length: 11 }, (_, i) => `${String(9 + i).padStart(2, '0')}:00`); // 09:00 … 19:00, sin solaparse
    const results = await Promise.all(times.map((t, i) => book(0, at(5, t), `Cliente ${i}`)));
    expect(countByStatus(results)).toEqual({ 201: 11 });
    await assertNoOverlaps();
  });

  it('el mismo horario en recursos distintos no compite', async () => {
    const start = at(5, '18:00');
    const results = await Promise.all([book(0, start, 'Ana'), book(1, start, 'Beto')]);
    expect(results.map((r) => r.status)).toEqual([201, 201]);
  });

  it('mezcla: 4 slots × 5 peticiones cada uno → exactamente 4 reservas', async () => {
    const starts = ['09:00', '11:00', '13:00', '15:00'].map((t) => at(6, t));
    const results = await Promise.all(starts.flatMap((s, i) => Array.from({ length: 5 }, (_, k) => book(0, s, `C${i}-${k}`))));
    expect(countByStatus(results)).toEqual({ 201: 4, 409: 16 });
    const { rows } = await pool.query("SELECT count(*) AS n FROM bookings WHERE status <> 'CANCELLED'");
    expect(Number(rows[0].n)).toBe(4);
  });

  it('cancelar y volver a reservar en carrera: el slot liberado se puede tomar una única vez', async () => {
    const start = at(5, '12:00');
    const first = await book(0, start, 'Original');
    await call('POST', `/api/admin/bookings/${first.body.booking.id}/cancel`, { token });
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) => book(0, start, `Reintento ${i}`)));
    expect(countByStatus(results)).toEqual({ 201: 1, 409: 7 });
    expect(await countActiveBookings(f.resourceIds[0]!, start)).toBe(1);
  });
});

describe('carrera al reprogramar', () => {
  it('dos turnos que se mueven al mismo horario: uno gana, el otro queda donde estaba', async () => {
    const a = await book(0, at(5, '10:00'), 'Ana');
    const b = await book(0, at(5, '12:00'), 'Beto');
    const target = at(5, '16:00');

    const [ra, rb] = await Promise.all([
      call('POST', `/api/admin/bookings/${a.body.booking.id}/reschedule`, { token, body: { startAt: target.toISOString() } }),
      call('POST', `/api/admin/bookings/${b.body.booking.id}/reschedule`, { token, body: { startAt: target.toISOString() } }),
    ]);
    expect([ra.status, rb.status].sort()).toEqual([200, 409]);
    const loser = ra.status === 409 ? ra : rb;
    expect(loser.body.error.code).toBe('SLOT_TAKEN');
    expect(await countActiveBookings(f.resourceIds[0]!, target)).toBe(1);

    // el perdedor conserva su horario original
    const loserId = ra.status === 409 ? a.body.booking.id : b.body.booking.id;
    const loserOriginal = ra.status === 409 ? at(5, '10:00') : at(5, '12:00');
    const after = await call('GET', `/api/admin/bookings/${loserId}`, { token });
    expect(after.body.booking.startAt).toBe(loserOriginal.toISOString());
    await assertNoOverlaps();
  });

  it('mover un turno mientras otro cliente reserva su horario anterior: nunca se pisan', async () => {
    for (let round = 0; round < 5; round++) {
      const day = 10 + round;
      const mine = await book(0, at(day, '10:00'), 'Mío');
      const [moved, taken] = await Promise.all([
        call('POST', `/api/admin/bookings/${mine.body.booking.id}/reschedule`, { token, body: { startAt: at(day, '14:00').toISOString() } }),
        book(0, at(day, '14:00'), 'Otro cliente'), // pelea por el destino
      ]);
      // O gana la reprogramación (y el otro cliente recibe 409), o gana el otro cliente (y la reprogramación recibe 409).
      const movedWon = moved.status === 200 && taken.status === 409;
      const takenWon = moved.status === 409 && taken.status === 201;
      expect(movedWon || takenWon).toBe(true);
      await assertNoOverlaps();
    }
  });
});

describe('carrera entre un bloqueo y una reserva', () => {
  it('nunca prosperan ambos: o hay turno o hay bloqueo', async () => {
    for (let i = 0; i < 8; i++) {
      const start = at(8 + i, '16:00');
      const [blockRes, bookRes] = await Promise.all([
        call('POST', '/api/admin/blocks', { token, body: { resourceId: f.resourceIds[0], startAt: start.toISOString(), endAt: at(8 + i, '17:00').toISOString(), reason: 'Mantenimiento' } }),
        book(0, start, `Cliente ${i}`),
      ]);
      const bothOk = blockRes.status === 201 && bookRes.status === 201;
      expect(bothOk).toBe(false);
      const oneOk = blockRes.status === 201 || bookRes.status === 201;
      expect(oneOk).toBe(true);
      if (blockRes.status === 201) expect(bookRes.body.error.code).toBe('RESOURCE_BLOCKED');
      else expect(blockRes.body.error.code).toBe('BLOCK_OVERLAPS_BOOKINGS');
    }
  });
});

describe('idempotencia bajo concurrencia', () => {
  it('10 reintentos simultáneos con la misma clave crean un único turno', async () => {
    const start = at(5, '19:00');
    const results = await Promise.all(Array.from({ length: 10 }, () => book(0, start, 'Mismo cliente', { 'Idempotency-Key': 'retry-concurrente-1' })));
    expect(countByStatus(results)).toEqual({ 201: 1, 200: 9 });
    expect(new Set(results.map((r) => r.body.booking.id)).size).toBe(1);
    const { rows } = await pool.query('SELECT count(*) AS n FROM bookings');
    expect(Number(rows[0].n)).toBe(1);
  });

  it('la misma clave simultánea contra dos recursos distintos tampoco duplica', async () => {
    const start = at(5, '19:00');
    const results = await Promise.all([
      book(0, start, 'Equis', { 'Idempotency-Key': 'misma-clave-12345' }),
      book(1, start, 'Equis', { 'Idempotency-Key': 'misma-clave-12345' }),
    ]);
    const { rows } = await pool.query('SELECT count(*) AS n FROM bookings');
    expect(Number(rows[0].n)).toBe(1);
    expect(results.some((r) => r.status === 201)).toBe(true);
    // el otro: o es un 422 (payload distinto) o una repetición; nunca un segundo turno
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
  });
});

describe('la garantía vive en la base de datos, no solo en la aplicación', () => {
  const insert = (c: pg.PoolClient | pg.Pool, start: Date, end: Date, status = 'CONFIRMED') =>
    c.query(
      `INSERT INTO bookings (business_id, resource_id, service_id, start_at, end_at, status, customer_name, customer_email, manage_token)
       VALUES ($1, $2, $3, $4, $5, $6, 'SQL directo', 'x@example.com', encode(sha256(random()::text::bytea), 'hex'))`,
      [f.businessId, f.resourceIds[0], f.serviceId, start, end, status],
    );

  it('insertar por SQL (saltándose la API) un turno solapado falla con exclusion_violation 23P01', async () => {
    await insert(pool, at(5, '10:00'), at(5, '11:00'));
    await expect(insert(pool, at(5, '10:30'), at(5, '11:30'))).rejects.toMatchObject({ code: '23P01', constraint: 'bookings_no_overlap' });
    await expect(insert(pool, at(5, '09:00'), at(5, '12:00'))).rejects.toMatchObject({ code: '23P01' }); // contenido
    await expect(insert(pool, at(5, '10:00'), at(5, '11:00'))).rejects.toMatchObject({ code: '23P01' }); // idéntico
  });

  it('intervalos semiabiertos: [10:00,11:00) y [11:00,12:00) coexisten', async () => {
    await insert(pool, at(5, '10:00'), at(5, '11:00'));
    await expect(insert(pool, at(5, '11:00'), at(5, '12:00'))).resolves.toBeDefined();
  });

  it('los turnos CANCELLED no ocupan el horario', async () => {
    await insert(pool, at(5, '10:00'), at(5, '11:00'), 'CANCELLED');
    await expect(insert(pool, at(5, '10:00'), at(5, '11:00'))).resolves.toBeDefined();
    await expect(insert(pool, at(5, '10:00'), at(5, '11:00'), 'CANCELLED')).resolves.toBeDefined(); // varios cancelados conviven
  });

  it('5 conexiones insertando a la vez el mismo rango, sin lock de aplicación: solo una gana y la base queda íntegra', async () => {
    // Sin el lock por recurso, las transacciones se esperan entre sí dentro del índice GiST y Postgres
    // desempata abortando a las demás: con 23P01 (colisión detectada) o 40P01 (deadlock resuelto).
    // Por eso la API serializa por recurso: evita ese camino lento. Pero la garantía no depende de eso.
    const clients = await Promise.all(Array.from({ length: 5 }, () => pool.connect()));
    try {
      const start = at(5, '15:00');
      const end = at(5, '16:00');
      // cada conexión corre su propia transacción: los INSERT compiten de verdad dentro de Postgres
      const outcomes = await Promise.allSettled(
        clients.map(async (c) => {
          await c.query('BEGIN');
          try {
            await insert(c, start, end);
            await c.query('COMMIT');
          } catch (err) {
            await c.query('ROLLBACK');
            throw err;
          }
        }),
      );
      expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(1);
      for (const o of outcomes.filter((o): o is PromiseRejectedResult => o.status === 'rejected')) {
        expect(['23P01', '40P01']).toContain((o.reason as { code: string }).code);
      }
      expect(await countActiveBookings(f.resourceIds[0]!, start)).toBe(1);
    } finally {
      clients.forEach((c) => c.release());
    }
  });

  it('un UPDATE que moverían un turno encima de otro también lo rechaza la base', async () => {
    await insert(pool, at(5, '10:00'), at(5, '11:00'));
    await insert(pool, at(5, '12:00'), at(5, '13:00'));
    await expect(
      pool.query("UPDATE bookings SET start_at = $1, end_at = $2 WHERE start_at = $3", [at(5, '10:30'), at(5, '11:30'), at(5, '12:00')]),
    ).rejects.toMatchObject({ code: '23P01' });
  });
});
