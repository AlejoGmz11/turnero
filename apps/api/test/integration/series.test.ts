import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { pool } from '../../src/shared/db.js';
import { weeklyStarts } from '../../src/modules/bookings/series.service.js';
import { at, bookingBody, createFixture, loginAs, makeCall, resetDb, startServer, type Call, type Fixture, type TestServer } from '../helpers.js';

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
  f = await createFixture({ autoConfirm: false });
  token = await loginAs(call, f.owner);
});

const series = (weeks: number, start = at(3, '20:00'), name = 'Los Pibes') =>
  call('POST', '/api/admin/bookings/series', { token, body: { ...bookingBody(f, 0, start, name), weeks } });

describe('turnos fijos semanales', () => {
  it('crea una semana por turno, a la misma hora local, confirmadas y con recordatorios', async () => {
    const res = await series(4);
    expect(res.status).toBe(201);
    expect(res.body.created).toHaveLength(4);
    expect(res.body.skipped).toEqual([]);
    const starts = res.body.created.map((b: { startAt: string }) => b.startAt);
    expect(starts).toEqual(weeklyStarts(at(3, '20:00'), 4, 'America/Argentina/Cordoba').map((d) => d.toISOString()));
    expect(res.body.created.every((b: { status: string; seriesId: string }) => b.status === 'CONFIRMED' && b.seriesId === res.body.seriesId)).toBe(true);
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM notification_jobs j JOIN bookings b ON b.id = j.booking_id WHERE b.series_id = $1', [res.body.seriesId]);
    expect(rows[0].n).toBeGreaterThan(0);
  });

  it('saltea las semanas ocupadas o bloqueadas sin perder las demás', async () => {
    // Semana 2 ocupada por otro cliente, semana 3 bloqueada por mantenimiento.
    await call('POST', `/api/public/${f.slug}/bookings`, { body: bookingBody(f, 0, at(10, '20:00'), 'Otro') });
    await call('POST', '/api/admin/blocks', { token, body: { resourceId: f.resourceIds[0], startAt: at(17, '19:00').toISOString(), endAt: at(17, '22:00').toISOString() } });

    const res = await series(4);
    expect(res.status).toBe(201);
    expect(res.body.created).toHaveLength(2);
    expect(res.body.skipped.map((s: { code: string }) => s.code)).toEqual(['SLOT_TAKEN', 'RESOURCE_BLOCKED']);
    const { rows } = await pool.query(
      "SELECT count(*)::int AS n FROM bookings WHERE resource_id = $1 AND status <> 'CANCELLED'",
      [f.resourceIds[0]],
    );
    expect(rows[0].n).toBe(3); // 2 de la serie + el del otro cliente
  });

  it('si no entra ninguna semana responde 409 y no deja nada a medias', async () => {
    for (const d of [3, 10]) await call('POST', `/api/public/${f.slug}/bookings`, { body: bookingBody(f, 0, at(d, '20:00'), 'Otro') });
    const res = await series(2);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SERIES_EMPTY');
    expect((await pool.query('SELECT count(*)::int AS n FROM booking_series')).rows[0].n).toBe(0);
  });

  it('cancelar la serie libera las semanas futuras', async () => {
    const res = await series(3);
    const cancel = await call('POST', `/api/admin/bookings/series/${res.body.seriesId}/cancel`, { token });
    expect(cancel.body).toEqual({ cancelled: 3 });
    // el horario vuelve a estar disponible
    const again = await call('POST', `/api/public/${f.slug}/bookings`, { body: bookingBody(f, 0, at(3, '20:00'), 'Nuevo') });
    expect(again.status).toBe(201);
  });

  it('valida semanas y aislamiento entre negocios', async () => {
    expect((await series(1)).status).toBe(400);
    expect((await series(60)).status).toBe(400);
    const res = await series(2);
    const other = await createFixture();
    const otherToken = await loginAs(call, other.owner);
    expect((await call('POST', `/api/admin/bookings/series/${res.body.seriesId}/cancel`, { token: otherToken })).status).toBe(404);
  });
});
