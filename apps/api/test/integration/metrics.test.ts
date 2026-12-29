import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { at, bookingBody, createFixture, localDate, loginAs, makeCall, resetDb, startServer, type Call, type Fixture, type TestServer } from '../helpers.js';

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
  f = await createFixture({ autoConfirm: true }); // 2 recursos, 09–21 todos los días, servicio de 60 min a $1.000
  token = await loginAs(call, f.owner);
});

describe('GET /api/admin/metrics', () => {
  it('resume turnos, ingresos y ocupación del rango con los datos reales', async () => {
    await call('POST', `/api/public/${f.slug}/bookings`, { body: bookingBody(f, 0, at(5, '10:00')) });
    await call('POST', `/api/public/${f.slug}/bookings`, { body: bookingBody(f, 1, at(5, '10:00')) });
    const third = await call('POST', `/api/public/${f.slug}/bookings`, { body: bookingBody(f, 0, at(5, '12:00')) });
    await call('POST', `/api/admin/bookings/${third.body.booking.id}/cancel`, { token });

    const res = await call('GET', `/api/admin/metrics?from=${localDate(5)}&days=1`, { token });
    expect(res.status).toBe(200);
    expect(res.body.totals).toMatchObject({ bookings: 2, confirmed: 2, cancelled: 1, revenueCents: 200_000 });
    // 2 h reservadas sobre 2 recursos × 12 h abiertas
    expect(res.body.totals.occupancy).toBeCloseTo(120 / 1440);
    expect(res.body.byResource).toHaveLength(2);
    expect(res.body.busiest).toMatchObject({ hour: 10, count: 2 });
  });

  it('valida el rango y no muestra datos de otro negocio', async () => {
    expect((await call('GET', '/api/admin/metrics?from=2026-02-30', { token })).status).toBe(400);
    expect((await call('GET', `/api/admin/metrics?from=${localDate(0)}&days=500`, { token })).status).toBe(400);

    await call('POST', `/api/public/${f.slug}/bookings`, { body: bookingBody(f, 0, at(5, '10:00')) });
    const other = await createFixture();
    const otherToken = await loginAs(call, other.owner);
    const res = await call('GET', `/api/admin/metrics?from=${localDate(5)}&days=1`, { token: otherToken });
    expect(res.body.totals.bookings).toBe(0);
  });
});
