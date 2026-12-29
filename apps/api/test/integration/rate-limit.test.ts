import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { env } from '../../src/config/env.js';
import { pool } from '../../src/shared/db.js';
import { MemoryStore, PostgresStore } from '../../src/shared/rate-limit.js';
import { at, bookingBody, createFixture, makeCall, resetDb, startServer, type Call, type Fixture, type TestServer } from '../helpers.js';

/** El resto de las suites corre con el limitador apagado; acá se prende solo para este archivo. */
let server: TestServer;
let call: Call;
let f: Fixture;

beforeAll(async () => {
  env.RATE_LIMIT_ENABLED = true;
  server = await startServer();
  call = makeCall(server.baseUrl);
  await resetDb();
  f = await createFixture({ autoConfirm: true });
});
afterAll(async () => {
  env.RATE_LIMIT_ENABLED = false;
  await server.close();
});

describe('rate limiting', () => {
  it('login: a partir del intento 11 con el mismo email responde 429 con Retry-After', async () => {
    const attempt = () => call('POST', '/api/auth/login', { body: { email: 'victima@test.dev', password: 'mala' } });
    for (let i = 0; i < 10; i++) expect((await attempt()).status).toBe(401);
    const blocked = await attempt();
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('TOO_MANY_REQUESTS');
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
  });

  it('reserva pública: el mismo email no puede reservar más de 5 veces por hora', async () => {
    const results = [];
    for (let i = 0; i < 6; i++) {
      const body = bookingBody(f, 0, at(5, `${String(9 + i).padStart(2, '0')}:00`), `Cliente ${i}`);
      body.customer = { name: `Cliente ${i}`, email: 'spam@example.com', phone: `+54935155510${i}0` };
      results.push((await call('POST', `/api/public/${f.slug}/bookings`, { body })).status);
    }
    expect(results).toEqual([201, 201, 201, 201, 201, 429]);
  });
});

describe('contadores compartidos en Postgres', () => {
  it('50 incrementos simultáneos sobre la misma clave no pierden ninguno (el upsert es atómico)', async () => {
    const store = new PostgresStore();
    const results = await Promise.all(Array.from({ length: 50 }, () => store.hit(['test:carrera'], 60_000)));
    const counts = results.map((r) => r[0]!.count).sort((a, b) => a - b);
    expect(counts).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
  });

  it('la ventana vencida vuelve a empezar de 1', async () => {
    const store = new PostgresStore();
    await store.hit(['test:ventana'], 60_000);
    await pool.query("UPDATE rate_limit_counters SET reset_at = now() - interval '1 second' WHERE key = 'test:ventana'");
    expect((await store.hit(['test:ventana'], 60_000))[0]!.count).toBe(1);
  });

  it('dos "réplicas" (dos stores distintos) comparten el mismo tope', async () => {
    const a = new PostgresStore();
    const b = new PostgresStore();
    await a.hit(['test:replicas'], 60_000);
    expect((await b.hit(['test:replicas'], 60_000))[0]!.count).toBe(2);
    // la versión en memoria, en cambio, cuenta por separado
    const m1 = new MemoryStore();
    const m2 = new MemoryStore();
    await m1.hit(['k'], 60_000);
    expect((await m2.hit(['k'], 60_000))[0]!.count).toBe(1);
  });
});
