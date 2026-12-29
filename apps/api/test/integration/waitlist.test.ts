import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { pool } from '../../src/shared/db.js';
import { MockProvider } from '../../src/modules/notifications/providers/mock.provider.js';
import { setProvidersForTesting } from '../../src/modules/notifications/registry.js';
import { processDueNotifications } from '../../src/modules/notifications/worker.js';
import { at, bookingBody, createFixture, localDate, loginAs, makeCall, resetDb, startServer, type Call, type Fixture, type TestServer } from '../helpers.js';

let server: TestServer;
let call: Call;
let f: Fixture;
let token: string;
let email: MockProvider;
let whatsapp: MockProvider;

beforeAll(async () => {
  server = await startServer();
  call = makeCall(server.baseUrl);
});
afterAll(() => server.close());
beforeEach(async () => {
  await resetDb();
  email = new MockProvider('EMAIL');
  whatsapp = new MockProvider('WHATSAPP');
  setProvidersForTesting({ EMAIL: email, WHATSAPP: whatsapp });
  f = await createFixture({ autoConfirm: true, resourceCount: 1 });
  token = await loginAs(call, f.owner);
});

const join = (customer: object, date = localDate(5), extra: object = {}) =>
  call('POST', `/api/public/${f.slug}/waitlist`, { body: { serviceId: f.serviceId, date, customer, ...extra } });

const waitlistJobs = async () =>
  (await pool.query("SELECT channel, status FROM notification_jobs WHERE kind = 'WAITLIST_OPENING' ORDER BY channel")).rows;

describe('lista de espera', () => {
  it('cuando se cancela un turno de ese día, avisa a los anotados con el link de reserva', async () => {
    const booked = await call('POST', `/api/public/${f.slug}/bookings`, { body: bookingBody(f, 0, at(5, '10:00')) });
    expect((await join({ name: 'Ana Espera', email: 'ana@example.com', phone: '+5493515550123' })).status).toBe(201);

    await call('POST', `/api/admin/bookings/${booked.body.booking.id}/cancel`, { token });
    expect(await waitlistJobs()).toEqual([
      { channel: 'EMAIL', status: 'PENDING' },
      { channel: 'WHATSAPP', status: 'PENDING' },
    ]);

    const summary = await processDueNotifications({ providers: { EMAIL: email, WHATSAPP: whatsapp } });
    expect(summary.sent).toBe(2);
    const msg = email.outbox.find((m) => m.to === 'ana@example.com')!;
    expect(msg.subject).toContain('Se liberó un horario');
    expect(msg.text).toContain(`http://web.test/b/${f.slug}?date=${localDate(5)}`);
    // Los recordatorios del turno cancelado NO salen.
    expect(email.outbox.some((m) => m.to === 'cliente@example.com')).toBe(false);
  });

  it('avisa una sola vez y solo a quien espera ese día', async () => {
    const a = await call('POST', `/api/public/${f.slug}/bookings`, { body: bookingBody(f, 0, at(5, '10:00')) });
    const b = await call('POST', `/api/public/${f.slug}/bookings`, { body: bookingBody(f, 0, at(5, '12:00')) });
    await join({ name: 'Ese día', email: 'si@example.com' });
    await join({ name: 'Otro día', email: 'no@example.com' }, localDate(6));

    await call('POST', `/api/admin/bookings/${a.body.booking.id}/cancel`, { token });
    await call('POST', `/api/admin/bookings/${b.body.booking.id}/cancel`, { token });
    const jobs = (await pool.query("SELECT w.customer_email FROM notification_jobs j JOIN waitlist_entries w ON w.id = j.waitlist_entry_id")).rows;
    expect(jobs).toEqual([{ customer_email: 'si@example.com' }]);
  });

  it('reprogramar también libera el horario viejo', async () => {
    const booked = await call('POST', `/api/public/${f.slug}/bookings`, { body: bookingBody(f, 0, at(5, '10:00')) });
    await join({ name: 'Ana', email: 'ana@example.com' });
    await call('POST', `/api/admin/bookings/${booked.body.booking.id}/reschedule`, { token, body: { startAt: at(6, '10:00').toISOString() } });
    expect(await waitlistJobs()).toHaveLength(1);
  });

  it('no deja anotarse dos veces ni para días pasados', async () => {
    expect((await join({ name: 'Ana', email: 'ana@example.com' })).status).toBe(201);
    const dup = await join({ name: 'Ana', email: 'ANA@example.com' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('ALREADY_WAITING');
    expect((await join({ name: 'Ana', email: 'ana@example.com' }, localDate(-1))).status).toBe(422);
    expect((await join({ name: 'Sin contacto' })).status).toBe(400);
  });
});
