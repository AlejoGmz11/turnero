import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { pool } from '../../src/shared/db.js';
import { at, bookingBody, createFixture, loginAs, makeCall, resetDb, startServer, localDate, type Call, type Fixture, type TestServer } from '../helpers.js';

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
  f = await createFixture();
  token = await loginAs(call, f.owner);
});

const create = (body: unknown, headers?: Record<string, string>) => call('POST', `/api/public/${f.slug}/bookings`, { body, headers });

describe('crear reserva (público)', () => {
  it('crea el turno en PENDING con su token de gestión y la hora en UTC', async () => {
    const res = await create(bookingBody(f, 0, at(5, '10:00')));
    expect(res.status).toBe(201);
    expect(res.body.booking).toMatchObject({ status: 'PENDING', source: 'CUSTOMER', resourceName: 'Recurso 1' });
    expect(res.body.booking.startAt).toBe(at(5, '10:00').toISOString());
    expect(res.body.booking.endAt).toBe(at(5, '11:00').toISOString());
    expect(res.body.booking.manageToken).toHaveLength(32);
  });

  it('nace CONFIRMED si el negocio confirma automático', async () => {
    const auto = await createFixture({ autoConfirm: true });
    const res = await call('POST', `/api/public/${auto.slug}/bookings`, { body: bookingBody(auto, 0, at(5, '10:00')) });
    expect(res.status).toBe(201);
    expect(res.body.booking.status).toBe('CONFIRMED');
  });

  it('400 con datos inválidos, detallando el campo', async () => {
    const body = { ...bookingBody(f, 0, at(5, '10:00')), customer: { name: 'A' } };
    const res = await create(body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.map((d: { path: string }) => d.path)).toContain('customer.name');
  });

  it('400 si falta email y teléfono', async () => {
    const res = await create({ ...bookingBody(f, 0, at(5, '10:00')), customer: { name: 'Sin contacto' } });
    expect(res.status).toBe(400);
  });

  it('400 con JSON malformado y 404 con negocio o ruta inexistente', async () => {
    const bad = await fetch(`${server.baseUrl}/api/public/${f.slug}/bookings`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{nope' });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: { code: string } }).error.code).toBe('INVALID_JSON');

    expect((await call('POST', '/api/public/no-existe/bookings', { body: bookingBody(f, 0, at(5, '10:00')) })).status).toBe(404);
    const route = await call('GET', '/api/nada');
    expect(route.status).toBe(404);
    expect(route.body.error.code).toBe('ROUTE_NOT_FOUND');
  });

  it.each(['Promo en bit.ly/abc', 'Entrá a https://x.y', 'escribime a yo@spam.com', 'Ganaste en premios.com.ar'])(
    'rechaza un nombre con links (los recordatorios no sirven para spam): %s',
    async (name) => {
      const res = await create(bookingBody(f, 0, at(5, '10:00'), name));
      expect(res.status).toBe(400);
      expect(res.body.error.details).toEqual([expect.objectContaining({ path: 'customer.name' })]);
    },
  );

  describe('reglas de negocio → 422', () => {
    it.each([
      ['fuera del horario de atención', '08:00', 'OUTSIDE_WORKING_HOURS'],
      ['no alineado a la grilla de 30 min', '10:10', 'OUTSIDE_WORKING_HOURS'],
      ['el turno no entra antes del cierre', '20:30', 'OUTSIDE_WORKING_HOURS'],
    ])('%s', async (_name, time, code) => {
      const res = await create(bookingBody(f, 0, at(5, time)));
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe(code);
    });

    it('rechaza horarios pasados y demasiado lejanos', async () => {
      const past = await create(bookingBody(f, 0, at(-1, '10:00')));
      expect(past.status).toBe(422);
      expect(past.body.error.code).toBe('IN_THE_PAST');

      const far = await create(bookingBody(f, 0, at(90, '10:00')));
      expect(far.status).toBe(422);
      expect(far.body.error.code).toBe('TOO_FAR_IN_ADVANCE');
    });

    it('rechaza turnos sobre un bloqueo', async () => {
      const block = await call('POST', '/api/admin/blocks', {
        token,
        body: { resourceId: f.resourceIds[0], startAt: at(5, '14:00').toISOString(), endAt: at(5, '16:00').toISOString(), reason: 'Mantenimiento' },
      });
      expect(block.status).toBe(201);

      const res = await create(bookingBody(f, 0, at(5, '15:00')));
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('RESOURCE_BLOCKED');
      // el otro recurso sigue libre
      expect((await create(bookingBody(f, 1, at(5, '15:00')))).status).toBe(201);
    });

    it('rechaza recursos inactivos y servicios que el recurso no presta', async () => {
      await call('PATCH', `/api/admin/resources/${f.resourceIds[0]}`, { token, body: { active: false } });
      const inactive = await create(bookingBody(f, 0, at(5, '10:00')));
      expect(inactive.status).toBe(422);
      expect(inactive.body.error.code).toBe('RESOURCE_INACTIVE');

      const other = await call('POST', '/api/admin/services', { token, body: { name: 'Otro', durationMinutes: 30, priceCents: 0 } });
      const res = await create({ ...bookingBody(f, 1, at(5, '10:00')), serviceId: other.body.service.id });
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('SERVICE_NOT_OFFERED');
    });
  });

  it('409 SLOT_TAKEN si el horario ya está ocupado, y los turnos pegados no chocan', async () => {
    expect((await create(bookingBody(f, 0, at(5, '10:00')))).status).toBe(201);

    const clash = await create(bookingBody(f, 0, at(5, '10:30'), 'Otro'));
    expect(clash.status).toBe(409);
    expect(clash.body.error.code).toBe('SLOT_TAKEN');

    expect((await create(bookingBody(f, 0, at(5, '11:00'), 'Pegado después'))).status).toBe(201);
    expect((await create(bookingBody(f, 0, at(5, '09:00'), 'Pegado antes'))).status).toBe(201);
  });
});

describe('idempotencia', () => {
  it('un reintento con la misma clave devuelve el mismo turno sin duplicarlo', async () => {
    const body = bookingBody(f, 0, at(5, '10:00'));
    const first = await create(body, { 'Idempotency-Key': 'retry-abc-12345' });
    const second = await create(body, { 'Idempotency-Key': 'retry-abc-12345' });
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.headers.get('idempotent-replay')).toBe('true');
    expect(second.body.booking.id).toBe(first.body.booking.id);
    expect(second.body.replayed).toBe(true);
  });

  it('la misma clave con otros datos es un error 422', async () => {
    await create(bookingBody(f, 0, at(5, '10:00')), { 'Idempotency-Key': 'retry-abc-12345' });
    const res = await create(bookingBody(f, 0, at(5, '12:00')), { 'Idempotency-Key': 'retry-abc-12345' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('el reintento sigue devolviendo el turno aunque el horario ya esté ocupado por él mismo', async () => {
    const body = bookingBody(f, 0, at(5, '10:00'));
    await create(body, { 'Idempotency-Key': 'retry-abc-12345' });
    // Sin la clave sería un 409 contra su propio turno; con la clave es una repetición.
    expect((await create(body)).status).toBe(409);
    expect((await create(body, { 'Idempotency-Key': 'retry-abc-12345' })).status).toBe(200);
  });

  it('400 si la clave tiene un formato inválido', async () => {
    const res = await create(bookingBody(f, 0, at(5, '10:00')), { 'Idempotency-Key': 'corta' });
    expect(res.status).toBe(400);
  });
});

describe('ciclo de vida desde el panel', () => {
  const admin = (method: string, path: string, body?: unknown) => call(method, `/api/admin${path}`, { token, body });

  it('confirmar → reprogramar → cancelar libera el horario', async () => {
    const created = await create(bookingBody(f, 0, at(5, '10:00')));
    const id = created.body.booking.id as string;

    const confirmed = await admin('POST', `/bookings/${id}/confirm`);
    expect(confirmed.body.booking.status).toBe('CONFIRMED');
    expect((await admin('POST', `/bookings/${id}/confirm`)).status).toBe(200); // idempotente

    const moved = await admin('POST', `/bookings/${id}/reschedule`, { startAt: at(5, '15:00').toISOString() });
    expect(moved.status).toBe(200);
    expect(moved.body.booking.startAt).toBe(at(5, '15:00').toISOString());
    expect(moved.body.booking.endAt).toBe(at(5, '16:00').toISOString());

    // el horario viejo quedó libre
    expect((await create(bookingBody(f, 0, at(5, '10:00'), 'Nuevo'))).status).toBe(201);

    const cancelled = await admin('POST', `/bookings/${id}/cancel`);
    expect(cancelled.body.booking.status).toBe('CANCELLED');
    expect((await admin('POST', `/bookings/${id}/cancel`)).status).toBe(200); // idempotente
    // y ahora el de las 15:00 también
    expect((await create(bookingBody(f, 0, at(5, '15:00'), 'Otro'))).status).toBe(201);

    expect((await admin('POST', `/bookings/${id}/confirm`)).body.error.code).toBe('BOOKING_CANCELLED');
    expect((await admin('POST', `/bookings/${id}/reschedule`, { startAt: at(6, '10:00').toISOString() })).body.error.code).toBe('BOOKING_CANCELLED');
  });

  it('reprogramar a un horario ocupado → 409 y el turno no se mueve', async () => {
    const a = await create(bookingBody(f, 0, at(5, '10:00'), 'Ana'));
    await create(bookingBody(f, 0, at(5, '12:00'), 'Beto'));

    const res = await admin('POST', `/bookings/${a.body.booking.id}/reschedule`, { startAt: at(5, '12:30').toISOString() });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SLOT_TAKEN');

    const after = await admin('GET', `/bookings/${a.body.booking.id}`);
    expect(after.body.booking.startAt).toBe(at(5, '10:00').toISOString());
  });

  it('reprogramar valida las mismas reglas que crear', async () => {
    const a = await create(bookingBody(f, 0, at(5, '10:00')));
    const id = a.body.booking.id;
    expect((await admin('POST', `/bookings/${id}/reschedule`, { startAt: at(5, '06:00').toISOString() })).body.error.code).toBe('OUTSIDE_WORKING_HOURS');
    expect((await admin('POST', `/bookings/${id}/reschedule`, { startAt: at(5, '10:00').toISOString() })).body.error.code).toBe('NOTHING_TO_CHANGE');
  });

  it('el dueño carga un turno manual: nace CONFIRMED', async () => {
    const res = await admin('POST', '/bookings', bookingBody(f, 1, at(5, '18:00'), 'Cliente de mostrador'));
    expect(res.status).toBe(201);
    expect(res.body.booking).toMatchObject({ status: 'CONFIRMED', source: 'OWNER' });
  });

  it('lista con filtros y no incluye cancelados salvo que se pidan', async () => {
    const a = await create(bookingBody(f, 0, at(5, '10:00'), 'Ana García'));
    await create(bookingBody(f, 1, at(5, '10:00'), 'Beto Pérez'));
    await admin('POST', `/bookings/${a.body.booking.id}/cancel`);

    const list = await admin('GET', '/bookings');
    expect(list.body.total).toBe(1);
    expect(list.body.items[0].customer.name).toBe('Beto Pérez');

    expect((await admin('GET', '/bookings?status=CANCELLED')).body.items[0].customer.name).toBe('Ana García');
    expect((await admin('GET', '/bookings?search=beto')).body.total).toBe(1);
    expect((await admin('GET', `/bookings?resourceId=${f.resourceIds[0]}`)).body.total).toBe(0);
  });

  it('el calendario devuelve recursos, franjas, turnos y bloqueos del rango', async () => {
    await create(bookingBody(f, 0, at(5, '10:00')));
    const res = await admin('GET', `/calendar?date=${localDate(5)}&days=1`);
    expect(res.status).toBe(200);
    expect(res.body.resources).toHaveLength(2);
    expect(res.body.resources[0].windows).toHaveLength(7);
    expect(res.body.bookings).toHaveLength(1);
  });

  it('no se puede bloquear encima de un turno vigente (409)', async () => {
    await create(bookingBody(f, 0, at(5, '10:00')));
    const res = await admin('POST', '/blocks', {
      resourceId: f.resourceIds[0],
      startAt: at(5, '09:30').toISOString(),
      endAt: at(5, '10:30').toISOString(),
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('BLOCK_OVERLAPS_BOOKINGS');
    expect(res.body.error.details.bookings).toHaveLength(1);
  });

  it('reemplaza las franjas de atención y rechaza solapamientos', async () => {
    const ok = await call('PUT', `/api/admin/resources/${f.resourceIds[0]}/availability`, {
      token,
      body: { rules: [{ weekday: 1, start: '08:00', end: '12:00' }, { weekday: 1, start: '14:00', end: '24:00' }] },
    });
    expect(ok.status).toBe(200);
    expect(ok.body.rules).toEqual([{ weekday: 1, start: '08:00', end: '12:00' }, { weekday: 1, start: '14:00', end: '24:00' }]);

    const bad = await call('PUT', `/api/admin/resources/${f.resourceIds[0]}/availability`, {
      token,
      body: { rules: [{ weekday: 2, start: '08:00', end: '12:00' }, { weekday: 2, start: '11:00', end: '13:00' }] },
    });
    expect(bad.status).toBe(422);
    expect(bad.body.error.code).toBe('OVERLAPPING_RULES');
  });
});

describe('autogestión del cliente por link', () => {
  it('ve, reprograma y cancela su turno con el token', async () => {
    const created = await create(bookingBody(f, 0, at(5, '10:00')));
    const { manageToken, id } = created.body.booking;

    const view = await call('GET', `/api/public/manage/${manageToken}`);
    expect(view.status).toBe(200);
    expect(view.body.booking.id).toBe(id);
    expect(view.body.business.slug).toBe(f.slug);

    const moved = await call('POST', `/api/public/manage/${manageToken}/reschedule`, { body: { startAt: at(5, '16:00').toISOString() } });
    expect(moved.status).toBe(200);
    expect(moved.body.booking.startAt).toBe(at(5, '16:00').toISOString());

    const cancelled = await call('POST', `/api/public/manage/${manageToken}/cancel`);
    expect(cancelled.body.booking.status).toBe('CANCELLED');
  });

  it('un token inventado es 404', async () => {
    expect((await call('GET', '/api/public/manage/inventado')).status).toBe(404);
  });

  it('dentro de la ventana de cancelación el cliente no puede modificar (422), el dueño sí', async () => {
    const strict = await createFixture({ cancelLimitHours: 24 * 30 }); // 30 días: cualquier turno cercano queda dentro
    const created = await call('POST', `/api/public/${strict.slug}/bookings`, { body: bookingBody(strict, 0, at(5, '10:00')) });
    const { manageToken, id } = created.body.booking;

    const cancel = await call('POST', `/api/public/manage/${manageToken}/cancel`);
    expect(cancel.status).toBe(422);
    expect(cancel.body.error.code).toBe('CANCELLATION_WINDOW_CLOSED');
    const resched = await call('POST', `/api/public/manage/${manageToken}/reschedule`, { body: { startAt: at(5, '12:00').toISOString() } });
    expect(resched.status).toBe(422);

    const ownerToken = await loginAs(call, strict.owner);
    expect((await call('POST', `/api/admin/bookings/${id}/cancel`, { token: ownerToken })).status).toBe(200);
  });
});

describe('autenticación y aislamiento entre negocios', () => {
  it('el panel exige un token válido', async () => {
    expect((await call('GET', '/api/admin/bookings')).status).toBe(401);
    expect((await call('GET', '/api/admin/bookings', { token: 'basura' })).status).toBe(401);
  });

  it('login incorrecto es 401 con mensaje uniforme', async () => {
    const wrongPass = await call('POST', '/api/auth/login', { body: { email: f.owner.email, password: 'incorrecta' } });
    const noUser = await call('POST', '/api/auth/login', { body: { email: 'nadie@test.dev', password: 'incorrecta' } });
    expect(wrongPass.status).toBe(401);
    expect(noUser.status).toBe(401);
    expect(wrongPass.body.error.message).toBe(noUser.body.error.message);
  });

  it('el token de un usuario borrado deja de servir aunque no haya vencido', async () => {
    expect((await call('GET', '/api/admin/bookings', { token })).status).toBe(200);
    await pool.query('DELETE FROM users WHERE business_id = $1', [f.businessId]);
    expect((await call('GET', '/api/admin/bookings', { token })).status).toBe(401);
  });

  it('/auth/me devuelve el negocio del usuario', async () => {
    const me = await call('GET', '/api/auth/me', { token });
    expect(me.body.user.business.slug).toBe(f.slug);
  });

  it('el dueño de un negocio no ve ni toca los turnos de otro', async () => {
    const created = await create(bookingBody(f, 0, at(5, '10:00')));
    const id = created.body.booking.id;

    const other = await createFixture();
    const otherToken = await loginAs(call, other.owner);

    expect((await call('GET', '/api/admin/bookings', { token: otherToken })).body.total).toBe(0);
    expect((await call('GET', `/api/admin/bookings/${id}`, { token: otherToken })).status).toBe(404);
    expect((await call('POST', `/api/admin/bookings/${id}/cancel`, { token: otherToken })).status).toBe(404);
    expect((await call('PATCH', `/api/admin/resources/${f.resourceIds[0]}`, { token: otherToken, body: { active: false } })).status).toBe(404);
    // y reservar sobre un recurso ajeno usando su propio negocio tampoco funciona
    const hijack = await call('POST', `/api/public/${other.slug}/bookings`, { body: bookingBody(f, 0, at(6, '10:00')) });
    expect(hijack.status).toBe(404);
  });
});
