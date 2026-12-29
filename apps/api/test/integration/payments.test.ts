import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { pool } from '../../src/shared/db.js';
import { expireUnpaid } from '../../src/modules/payments/payments.service.js';
import { MercadoPagoProvider, MockPaymentProvider, setPaymentProviderForTesting } from '../../src/modules/payments/provider.js';
import { at, bookingBody, createFixture, localDate, loginAs, makeCall, resetDb, startServer, type Call, type Fixture, type TestServer } from '../helpers.js';

let server: TestServer;
let call: Call;
let f: Fixture;
let token: string;
let mock: MockPaymentProvider;

beforeAll(async () => {
  server = await startServer();
  call = makeCall(server.baseUrl);
});
afterAll(async () => {
  setPaymentProviderForTesting(undefined);
  await server.close();
});
beforeEach(async () => {
  await resetDb();
  mock = new MockPaymentProvider();
  setPaymentProviderForTesting(mock);
  f = await createFixture({ autoConfirm: true, resourceCount: 1 });
  token = await loginAs(call, f.owner);
  await pool.query('UPDATE services SET deposit_cents = 500000 WHERE id = $1', [f.serviceId]); // seña de $5.000
});

const book = (time = '10:00', name = 'Con seña') => call('POST', `/api/public/${f.slug}/bookings`, { body: bookingBody(f, 0, at(5, time), name) });
const refOf = async (id: string) => (await pool.query('SELECT payment_ref FROM bookings WHERE id = $1', [id])).rows[0].payment_ref as string;

describe('seña online', () => {
  it('un servicio con seña deja el turno pendiente, retiene el horario y devuelve el link de pago', async () => {
    const res = await book();
    expect(res.status).toBe(201);
    expect(res.body.booking.status).toBe('PENDING'); // aunque el negocio confirme al instante
    expect(res.body.booking.payment).toMatchObject({ status: 'PENDING', depositCents: 500000 });
    expect(res.body.booking.payment.checkoutUrl).toMatch(/\/pago-simulado\//);
    // el horario está tomado mientras se paga
    expect((await book('10:00', 'Otro')).status).toBe(409);
  });

  it('el pago aprobado confirma el turno y es idempotente', async () => {
    const { body } = await book();
    const id = body.booking.id;
    const ref = await refOf(id);
    const first = await call('POST', `/api/payments/mock/${id}/approve`, { body: { ref } });
    expect(first.body.outcome).toBe('confirmed');
    const again = await call('POST', `/api/payments/mock/${id}/approve`, { body: { ref } });
    expect(again.body.outcome).toBe('ignored');

    const managed = await call('GET', `/api/public/manage/${body.booking.manageToken}`);
    expect(managed.body.booking.status).toBe('CONFIRMED');
    expect(managed.body.booking.payment.status).toBe('PAID');
    const { rows } = await pool.query("SELECT count(*)::int AS n FROM notification_jobs WHERE booking_id = $1 AND status = 'PENDING'", [id]);
    expect(rows[0].n).toBeGreaterThan(0); // recordatorios activos
  });

  it('si no se paga a tiempo, el horario se libera y avisa a la lista de espera', async () => {
    const { body } = await book();
    await call('POST', `/api/public/${f.slug}/waitlist`, { body: { serviceId: f.serviceId, date: localDate(5), customer: { name: 'Espera', email: 'espera@example.com' } } });
    await pool.query("UPDATE bookings SET payment_due_at = now() - interval '1 minute' WHERE id = $1", [body.booking.id]);

    expect(await expireUnpaid()).toBe(1);
    const { rows } = await pool.query('SELECT status, payment_status FROM bookings WHERE id = $1', [body.booking.id]);
    expect(rows[0]).toEqual({ status: 'CANCELLED', payment_status: 'EXPIRED' });
    expect((await book('10:00', 'Ahora sí')).status).toBe(201);
    expect((await pool.query("SELECT count(*)::int AS n FROM notification_jobs WHERE kind = 'WAITLIST_OPENING'")).rows[0].n).toBe(1);
  });

  it('pago que llega tarde: recupera el turno si el horario sigue libre, si no lo deja para devolver', async () => {
    const a = (await book()).body.booking;
    await pool.query("UPDATE bookings SET payment_due_at = now() - interval '1 minute' WHERE id = $1", [a.id]);
    await expireUnpaid();
    const ref = await refOf(a.id);
    expect((await call('POST', `/api/payments/mock/${a.id}/approve`, { body: { ref } })).body.outcome).toBe('confirmed');

    const b = (await book('12:00')).body.booking;
    await pool.query("UPDATE bookings SET payment_due_at = now() - interval '1 minute' WHERE id = $1", [b.id]);
    await expireUnpaid();
    await call('POST', '/api/admin/bookings', { token, body: bookingBody(f, 0, at(5, '12:00'), 'Lo tomó otro') });
    expect((await call('POST', `/api/payments/mock/${b.id}/approve`, { body: { ref: await refOf(b.id) } })).body.outcome).toBe('late');
  });

  it('el dueño que carga a mano no pasa por la seña', async () => {
    const res = await call('POST', '/api/admin/bookings', { token, body: bookingBody(f, 0, at(5, '14:00')) });
    expect(res.body.booking).toMatchObject({ status: 'CONFIRMED', payment: { status: 'NOT_REQUIRED' } });
  });
});

describe('firma del webhook de Mercado Pago', () => {
  const mp = new MercadoPagoProvider({ accessToken: 'TEST-x', webhookSecret: 'secreto-de-prueba', notificationUrl: 'https://api.test/api/payments/webhook' });
  const sign = (manifest: string) => createHmac('sha256', 'secreto-de-prueba').update(manifest).digest('hex');

  it('acepta la firma correcta y rechaza la alterada o ausente', () => {
    const v1 = sign('id:123abc;request-id:req-1;ts:1742505638683;');
    expect(mp.verifyWebhook({ 'x-signature': `ts=1742505638683,v1=${v1}`, 'x-request-id': 'req-1' }, '123ABC')).toBe(true); // el id va en minúsculas
    expect(mp.verifyWebhook({ 'x-signature': `ts=1742505638683,v1=${v1}`, 'x-request-id': 'req-2' }, '123abc')).toBe(false);
    expect(mp.verifyWebhook({ 'x-request-id': 'req-1' }, '123abc')).toBe(false);
  });

  it('el endpoint rechaza notificaciones sin firma válida', async () => {
    setPaymentProviderForTesting(mp);
    const res = await call('POST', '/api/payments/webhook?data.id=1&type=payment', { body: { type: 'payment', data: { id: '1' } } });
    expect(res.status).toBe(401);
    setPaymentProviderForTesting(mock);
  });
});
