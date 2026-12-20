import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { at, bookingBody, createFixture, localDate, loginAs, makeCall, resetDb, startServer, type Call, type Fixture, type TestServer } from '../helpers.js';

let server: TestServer;
let call: Call;
let f: Fixture;

beforeAll(async () => {
  server = await startServer();
  call = makeCall(server.baseUrl);
});
afterAll(() => server.close());
beforeEach(async () => {
  await resetDb();
  f = await createFixture();
});

const slots = async (daysAhead: number, resourceIndex = 0) => {
  const res = await call('GET', `/api/public/${f.slug}/availability?serviceId=${f.serviceId}&date=${localDate(daysAhead)}`);
  expect(res.status).toBe(200);
  return res.body.resources[resourceIndex].slots as { startAt: string; endAt: string }[];
};

describe('disponibilidad', () => {
  it('ofrece la grilla completa de un día libre, en UTC y con la zona del negocio', async () => {
    const res = await call('GET', `/api/public/${f.slug}/availability?serviceId=${f.serviceId}&date=${localDate(5)}`);
    expect(res.body.timezone).toBe('America/Argentina/Cordoba');
    expect(res.body.resources).toHaveLength(2);
    const s = res.body.resources[0].slots;
    expect(s).toHaveLength(23); // 09:00 … 20:00 cada 30 min, turnos de 60
    expect(s[0].startAt).toBe(at(5, '09:00').toISOString());
    expect(s.at(-1).endAt).toBe(at(5, '21:00').toISOString());
  });

  it('un turno quita los slots que lo pisan y cancelarlo los devuelve', async () => {
    const created = await call('POST', `/api/public/${f.slug}/bookings`, { body: bookingBody(f, 0, at(5, '10:00')) });
    const taken = new Set((await slots(5)).map((s) => s.startAt));
    // 09:30, 10:00 y 10:30 se solapan con 10:00–11:00; 09:00 y 11:00 no.
    expect(taken.has(at(5, '09:30').toISOString())).toBe(false);
    expect(taken.has(at(5, '10:00').toISOString())).toBe(false);
    expect(taken.has(at(5, '10:30').toISOString())).toBe(false);
    expect(taken.has(at(5, '09:00').toISOString())).toBe(true);
    expect(taken.has(at(5, '11:00').toISOString())).toBe(true);
    expect(await slots(5)).toHaveLength(20);
    expect(await slots(5, 1)).toHaveLength(23); // el otro recurso no se entera

    const token = await loginAs(call, f.owner);
    await call('POST', `/api/admin/bookings/${created.body.booking.id}/cancel`, { token });
    expect(await slots(5)).toHaveLength(23);
  });

  it('los bloqueos quitan slots', async () => {
    const token = await loginAs(call, f.owner);
    await call('POST', '/api/admin/blocks', { token, body: { resourceId: f.resourceIds[0], startAt: at(5, '12:00').toISOString(), endAt: at(5, '13:00').toISOString() } });
    expect(await slots(5)).toHaveLength(20);
  });

  it('un recurso inactivo no aparece', async () => {
    const token = await loginAs(call, f.owner);
    await call('PATCH', `/api/admin/resources/${f.resourceIds[0]}`, { token, body: { active: false } });
    const res = await call('GET', `/api/public/${f.slug}/availability?serviceId=${f.serviceId}&date=${localDate(5)}`);
    expect(res.body.resources.map((r: { name: string }) => r.name)).toEqual(['Recurso 2']);
  });

  it('un servicio más largo ofrece menos slots', async () => {
    const token = await loginAs(call, f.owner);
    const long = await call('POST', '/api/admin/services', { token, body: { name: 'Largo', durationMinutes: 120, priceCents: 1 } });
    await call('PATCH', `/api/admin/resources/${f.resourceIds[0]}`, { token, body: { serviceIds: [f.serviceId, long.body.service.id] } });
    const res = await call('GET', `/api/public/${f.slug}/availability?serviceId=${long.body.service.id}&date=${localDate(5)}&resourceId=${f.resourceIds[0]}`);
    expect(res.body.resources).toHaveLength(1);
    expect(res.body.resources[0].slots).toHaveLength(21); // 09:00 … 19:00
  });

  it('un día sin franjas no tiene slots y valida los parámetros', async () => {
    const token = await loginAs(call, f.owner);
    await call('PUT', `/api/admin/resources/${f.resourceIds[0]}/availability`, { token, body: { rules: [] } });
    expect(await slots(5)).toEqual([]);
    expect((await call('GET', `/api/public/${f.slug}/availability?serviceId=${f.serviceId}&date=mañana`)).status).toBe(400);
    // pasa el regex pero no existe: antes respondía 500
    expect((await call('GET', `/api/public/${f.slug}/availability?serviceId=${f.serviceId}&date=2026-02-30`)).status).toBe(400);
    expect((await call('GET', `/api/public/${f.slug}/availability?date=${localDate(5)}`)).status).toBe(400);
  });
});
