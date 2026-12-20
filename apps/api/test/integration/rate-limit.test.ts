import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { env } from '../../src/config/env.js';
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
