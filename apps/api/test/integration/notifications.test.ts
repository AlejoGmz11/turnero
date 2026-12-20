import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { pool } from '../../src/shared/db.js';
import { MockProvider } from '../../src/modules/notifications/providers/mock.provider.js';
import { setProvidersForTesting } from '../../src/modules/notifications/registry.js';
import { processDueNotifications } from '../../src/modules/notifications/worker.js';
import { at, bookingBody, createFixture, loginAs, makeCall, resetDb, startServer, type Call, type Fixture, type TestServer } from '../helpers.js';

let server: TestServer;
let call: Call;
let f: Fixture;
let token: string;
let email: MockProvider;
let whatsapp: MockProvider;

const providers = () => ({ EMAIL: email, WHATSAPP: whatsapp });

beforeAll(async () => {
  server = await startServer();
  call = makeCall(server.baseUrl);
});
afterAll(() => server.close());

beforeEach(async () => {
  await resetDb();
  email = new MockProvider('EMAIL');
  whatsapp = new MockProvider('WHATSAPP');
  setProvidersForTesting(providers());
  f = await createFixture({ autoConfirm: true });
  token = await loginAs(call, f.owner);
});

const book = async (daysAhead = 5, time = '10:00', customer?: object) => {
  const body = { ...bookingBody(f, 0, at(daysAhead, time)), ...(customer ? { customer } : {}) };
  const res = await call('POST', `/api/public/${f.slug}/bookings`, { body });
  expect(res.status).toBe(201);
  return res.body.booking as { id: string; manageToken: string };
};

describe('disparo manual desde el panel', () => {
  it('POST /notifications/run solo procesa los recordatorios del negocio que lo pide', async () => {
    const mine = await book();
    const other = await createFixture({ autoConfirm: true });
    const theirs = await call('POST', `/api/public/${other.slug}/bookings`, { body: bookingBody(other, 0, at(5, '10:00')) });
    expect(theirs.status).toBe(201);
    await pool.query("UPDATE notification_jobs SET next_attempt_at = now() - interval '1 minute'");

    const res = await call('POST', '/api/admin/notifications/run', { token });
    expect(res.body.summary).toEqual({ sent: 4, failed: 0, skipped: 0 });
    expect((await jobs(mine.id)).every((j) => j.status === 'SENT')).toBe(true);
    expect((await jobs(theirs.body.booking.id)).every((j) => j.status === 'PENDING')).toBe(true);
  });
});

const jobs = async (bookingId: string) =>
  (await pool.query('SELECT channel, kind, status, attempts, scheduled_for, skip_reason, last_error FROM notification_jobs WHERE booking_id = $1 ORDER BY channel, kind', [bookingId])).rows;

describe('agendado de recordatorios', () => {
  it('crea 24 h y 2 h por cada canal con dato de contacto', async () => {
    const b = await book();
    const rows = await jobs(b.id);
    expect(rows.map((r) => `${r.channel}:${r.kind}`)).toEqual(['EMAIL:REMINDER_24H', 'EMAIL:REMINDER_2H', 'WHATSAPP:REMINDER_24H', 'WHATSAPP:REMINDER_2H']);
    expect(rows.every((r) => r.status === 'PENDING')).toBe(true);
    const h24 = rows.find((r) => r.channel === 'EMAIL' && r.kind === 'REMINDER_24H')!;
    expect(h24.scheduled_for.toISOString()).toBe(new Date(at(5, '10:00').getTime() - 24 * 3600_000).toISOString());
  });

  it('solo agenda los canales que el cliente informó', async () => {
    const onlyEmail = await book(5, '12:00', { name: 'Solo email', email: 'a@example.com' });
    expect((await jobs(onlyEmail.id)).map((r) => r.channel)).toEqual(['EMAIL', 'EMAIL']);
    const onlyPhone = await book(5, '14:00', { name: 'Solo tel', phone: '+5493515551234' });
    expect((await jobs(onlyPhone.id)).map((r) => r.channel)).toEqual(['WHATSAPP', 'WHATSAPP']);
  });

  it('no agenda un recordatorio cuya ventana ya pasó', async () => {
    // Turno dentro de ~1 día pero a menos de 24 h: el de 24 h ya pasó, solo queda el de 2 h.
    // Se arma moviendo el reloj del servicio: se inserta la reserva con "ahora" simulado.
    const { createBooking } = await import('../../src/modules/bookings/bookings.service.js');
    const { findBusinessBySlug } = await import('../../src/modules/business/business.repo.js');
    const business = await findBusinessBySlug(pool, f.slug);
    const start = at(5, '10:00');
    const { booking } = await createBooking(
      business,
      { resourceId: f.resourceIds[0]!, serviceId: f.serviceId, startAt: start, customer: { name: 'Tarde', email: 'tarde@example.com' }, source: 'CUSTOMER' },
      new Date(start.getTime() - 5 * 3600_000), // "ahora" = 5 h antes del turno
    );
    expect((await jobs(booking.id)).map((r) => r.kind)).toEqual(['REMINDER_2H']);
  });

  it('cancelar el turno marca los recordatorios pendientes como SKIPPED', async () => {
    const b = await book();
    await call('POST', `/api/admin/bookings/${b.id}/cancel`, { token });
    const rows = await jobs(b.id);
    expect(rows.every((r) => r.status === 'SKIPPED' && r.skip_reason === 'booking_cancelled')).toBe(true);
    // y el worker no envía nada aunque el momento llegue
    const summary = await processDueNotifications({ now: at(5, '12:00'), providers: providers() });
    expect(summary).toEqual({ sent: 0, failed: 0, skipped: 0 });
    expect(email.outbox).toHaveLength(0);
  });

  it('reprogramar mueve los recordatorios a la nueva fecha y rehabilita los ya enviados', async () => {
    const b = await book();
    await processDueNotifications({ now: new Date(at(5, '10:00').getTime() - 23 * 3600_000), providers: providers() }); // vence el de 24 h
    expect((await jobs(b.id)).filter((r) => r.status === 'SENT')).toHaveLength(2);

    await call('POST', `/api/admin/bookings/${b.id}/reschedule`, { token, body: { startAt: at(7, '16:00').toISOString() } });
    const rows = await jobs(b.id);
    expect(rows.every((r) => r.status === 'PENDING' && r.attempts === 0)).toBe(true);
    const h24 = rows.find((r) => r.channel === 'EMAIL' && r.kind === 'REMINDER_24H')!;
    expect(h24.scheduled_for.toISOString()).toBe(new Date(at(7, '16:00').getTime() - 24 * 3600_000).toISOString());
  });
});

describe('worker', () => {
  it('envía por cada canal, registra SENT y no repite el envío', async () => {
    const b = await book();
    const now = new Date(at(5, '10:00').getTime() - 23 * 3600_000);
    expect(await processDueNotifications({ now, providers: providers() })).toEqual({ sent: 2, failed: 0, skipped: 0 });

    expect(email.outbox).toHaveLength(1);
    expect(email.outbox[0]).toMatchObject({ to: 'cliente@example.com' });
    expect(email.outbox[0]!.text).toContain(`http://web.test/manage/${b.manageToken}`);
    expect(email.outbox[0]!.text).toContain('10:00'); // hora local, no UTC (13:00)
    expect(whatsapp.outbox[0]).toMatchObject({ to: '+5493515550000' });

    expect(await processDueNotifications({ now, providers: providers() })).toEqual({ sent: 0, failed: 0, skipped: 0 });
    expect(email.outbox).toHaveLength(1);
  });

  it('no toma recordatorios antes de su hora', async () => {
    await book();
    const early = new Date(at(5, '10:00').getTime() - 30 * 3600_000);
    expect(await processDueNotifications({ now: early, providers: providers() })).toEqual({ sent: 0, failed: 0, skipped: 0 });
  });

  it('ante un fallo queda FAILED con backoff y se reintenta; al agotar intentos queda FAILED definitivo', async () => {
    const b = await book();
    const t0 = new Date(at(5, '10:00').getTime() - 23 * 3600_000);
    email.failWith = () => new Error('SMTP caído');

    expect(await processDueNotifications({ now: t0, providers: providers() })).toEqual({ sent: 1, failed: 1, skipped: 0 }); // WhatsApp sí salió
    let row = (await jobs(b.id)).find((r) => r.channel === 'EMAIL' && r.kind === 'REMINDER_24H')!;
    expect(row).toMatchObject({ status: 'FAILED', attempts: 1, last_error: 'SMTP caído' });

    // antes del backoff (2 min) no se reintenta
    expect((await processDueNotifications({ now: new Date(t0.getTime() + 60_000), providers: providers() })).failed).toBe(0);
    // pasado el backoff, falla de nuevo (intento 2) y luego el 3.º agota los intentos
    expect((await processDueNotifications({ now: new Date(t0.getTime() + 3 * 60_000), providers: providers() })).failed).toBe(1);
    expect((await processDueNotifications({ now: new Date(t0.getTime() + 10 * 60_000), providers: providers() })).failed).toBe(1);
    row = (await jobs(b.id)).find((r) => r.channel === 'EMAIL' && r.kind === 'REMINDER_24H')!;
    expect(row).toMatchObject({ status: 'FAILED', attempts: 3 });
    // agotado: ya no se toma más
    expect((await processDueNotifications({ now: new Date(t0.getTime() + 24 * 3600_000 / 2), providers: providers() })).failed).toBe(0);
  });

  it('se recupera cuando el proveedor vuelve y permite el reintento manual desde el panel', async () => {
    const b = await book();
    const t0 = new Date(at(5, '10:00').getTime() - 23 * 3600_000);
    let down = true;
    email.failWith = () => (down ? new Error('timeout') : undefined);

    await processDueNotifications({ now: t0, providers: providers() });
    down = false;
    const retried = await processDueNotifications({ now: new Date(t0.getTime() + 3 * 60_000), providers: providers() });
    expect(retried.sent).toBe(1);
    expect((await jobs(b.id)).find((r) => r.channel === 'EMAIL' && r.kind === 'REMINDER_24H')).toMatchObject({ status: 'SENT', attempts: 2, last_error: null });

    // Reintento manual de un FAILED definitivo
    down = true;
    await processDueNotifications({ now: new Date(at(5, '10:00').getTime() - 90 * 60_000), providers: providers() }); // 2 h: falla (1)
    await processDueNotifications({ now: new Date(at(5, '10:00').getTime() - 80 * 60_000), providers: providers() }); // falla (2)
    await processDueNotifications({ now: new Date(at(5, '10:00').getTime() - 60 * 60_000), providers: providers() }); // falla (3)
    const failed = await call('GET', '/api/admin/notifications?status=FAILED', { token });
    expect(failed.body.notifications).toHaveLength(1);
    const id = failed.body.notifications[0].id;

    down = false;
    expect((await call('POST', `/api/admin/notifications/${id}/retry`, { token })).status).toBe(202);
    expect((await processDueNotifications({ now: new Date(Date.now() + 60_000), providers: providers() })).sent).toBe(1);
    expect((await call('POST', `/api/admin/notifications/${id}/retry`, { token })).status).toBe(422); // ya está SENT
  });

  it('no envía recordatorios de turnos sin confirmar, y los reactiva al confirmar', async () => {
    const pendingBiz = await createFixture({ autoConfirm: false });
    const t = await loginAs(call, pendingBiz.owner);
    const created = await call('POST', `/api/public/${pendingBiz.slug}/bookings`, { body: bookingBody(pendingBiz, 0, at(5, '10:00')) });
    const id = created.body.booking.id as string;

    const now = new Date(at(5, '10:00').getTime() - 23 * 3600_000);
    const summary = await processDueNotifications({ now, providers: providers() });
    expect(summary).toEqual({ sent: 0, failed: 0, skipped: 2 }); // el de 24 h, por canal
    expect((await jobs(id)).filter((r) => r.kind === 'REMINDER_24H').every((r) => r.skip_reason === 'booking_not_confirmed')).toBe(true);

    // Al confirmar (el reloj real está 5 días antes del turno) todos los recordatorios vuelven a ser
    // futuros: se reactivan los omitidos y se envían cuando corresponde.
    await call('POST', `/api/admin/bookings/${id}/confirm`, { token: t });
    expect((await jobs(id)).every((r) => r.status === 'PENDING' && r.skip_reason === null)).toBe(true);
    const later = new Date(at(5, '10:00').getTime() - 90 * 60_000);
    expect((await processDueNotifications({ now: later, providers: providers() })).sent).toBe(4);
  });

  it('omite si el turno ya empezó', async () => {
    const b = await book();
    const after = new Date(at(5, '10:00').getTime() + 60_000);
    const summary = await processDueNotifications({ now: after, providers: providers() });
    expect(summary).toEqual({ sent: 0, failed: 0, skipped: 4 });
    expect((await jobs(b.id)).every((r) => r.skip_reason === 'booking_started')).toBe(true);
  });

  it('dos workers a la vez no envían dos veces el mismo recordatorio (SKIP LOCKED)', async () => {
    for (let i = 0; i < 6; i++) await book(5, `${10 + i}:00`.padStart(5, '0'), { name: `Cliente ${i}`, email: `c${i}@example.com` });
    // Momento en que todos los recordatorios ya vencieron y ningún turno empezó (el último es a las 15:00).
    const late = new Date(at(5, '10:00').getTime() - 60_000);
    const results = await Promise.all([1, 2, 3].map(() => processDueNotifications({ now: late, providers: providers() })));
    const sent = results.reduce((n, r) => n + r.sent, 0);
    const { rows } = await pool.query("SELECT count(*) AS n FROM notification_jobs WHERE status = 'SENT'");
    expect(sent).toBe(Number(rows[0].n));
    // Cada envío real corresponde a exactamente un job SENT con un solo intento: no hubo duplicados.
    expect(email.outbox.length).toBe(sent);
    const attempts = await pool.query("SELECT DISTINCT attempts FROM notification_jobs WHERE status = 'SENT'");
    expect(attempts.rows).toEqual([{ attempts: 1 }]);
  });
});

describe('panel de notificaciones', () => {
  it('lista el estado de cada recordatorio', async () => {
    await book();
    const res = await call('GET', '/api/admin/notifications', { token });
    expect(res.status).toBe(200);
    expect(res.body.notifications).toHaveLength(4);
    expect(res.body.notifications[0]).toMatchObject({ status: 'PENDING', attempts: 0, customerName: 'Cliente de prueba' });
  });

  it('"ejecutar ahora" corre un ciclo del worker', async () => {
    const res = await call('POST', '/api/admin/notifications/run', { token });
    expect(res.status).toBe(200);
    expect(res.body.summary).toEqual({ sent: 0, failed: 0, skipped: 0 });
  });
});
