import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { slugify } from '../../src/modules/accounts/accounts.service.js';
import { createFixture, localDate, loginAs, makeCall, resetDb, startServer, type Call, type Fixture, type TestServer } from '../helpers.js';

let server: TestServer;
let call: Call;

beforeAll(async () => {
  server = await startServer();
  call = makeCall(server.baseUrl);
});
afterAll(() => server.close());
beforeEach(() => resetDb());

const signup = (over: Record<string, unknown> = {}) =>
  call('POST', '/api/auth/register', {
    body: { businessName: 'Peluquería Lú', kind: 'peluqueria', ownerName: 'Lucía Pérez', email: 'lu@test.dev', password: 'clave1234', ...over },
  });

describe('alta de negocio', () => {
  it('crea negocio, dueño y un punto de partida reservable, y deja la sesión iniciada', async () => {
    const res = await signup();
    expect(res.status).toBe(201);
    expect(res.body.user.business).toMatchObject({ slug: 'peluqueria-lu', name: 'Peluquería Lú', kind: 'peluqueria' });

    const me = await call('GET', '/api/auth/me', { token: res.body.token });
    expect(me.body.user.email).toBe('lu@test.dev');

    // La página pública ya funciona: servicio y recurso de arranque con horarios.
    const cat = await call('GET', '/api/public/peluqueria-lu');
    expect(cat.body.services).toHaveLength(1);
    expect(cat.body.resources).toHaveLength(1);
    let slots = 0;
    for (let d = 1; d <= 7 && slots === 0; d++) {
      const av = await call('GET', `/api/public/peluqueria-lu/availability?serviceId=${cat.body.services[0].id}&date=${localDate(d)}`);
      slots = av.body.resources[0].slots.length;
    }
    expect(slots).toBeGreaterThan(0);
  });

  it('rechaza slug o email repetidos con 409 y contraseñas débiles con 400', async () => {
    expect((await signup()).status).toBe(201);
    const sameSlug = await signup({ email: 'otra@test.dev' });
    expect(sameSlug.status).toBe(409);
    expect(sameSlug.body.error.code).toBe('SLUG_TAKEN');
    const sameEmail = await signup({ businessName: 'Otro negocio', email: 'LU@test.dev' });
    expect(sameEmail.body.error.code).toBe('EMAIL_TAKEN');
    expect((await signup({ businessName: 'Tercero', email: 'x@test.dev', password: 'corta' })).status).toBe(400);
    expect((await signup({ businessName: 'Cuarto', email: 'y@test.dev', password: 'sololetras' })).status).toBe(400);
  });

  it('slugify quita acentos y símbolos', () => {
    expect(slugify('  Barbería Don Corte!! ')).toBe('barberia-don-corte');
    expect(slugify('Fútbol 5 — La Doce')).toBe('futbol-5-la-doce');
  });
});

describe('ajustes y equipo', () => {
  let f: Fixture;
  let token: string;
  beforeEach(async () => {
    f = await createFixture();
    token = await loginAs(call, f.owner);
  });

  it('el dueño cambia los ajustes de su negocio y se validan', async () => {
    const res = await call('PATCH', '/api/admin/business', { token, body: { name: 'Nuevo nombre', autoConfirm: true, cancelLimitHours: 6 } });
    expect(res.status).toBe(200);
    expect(res.body.business).toMatchObject({ name: 'Nuevo nombre', autoConfirm: true, cancelLimitHours: 6 });
    expect((await call('PATCH', '/api/admin/business', { token, body: { timezone: 'Marte/Olympus' } })).status).toBe(400);
    expect((await call('PATCH', '/api/admin/business', { token, body: { slotStepMinutes: 1 } })).status).toBe(400);
  });

  it('suma un colaborador que puede entrar, y se puede dar de baja (pero no a uno mismo)', async () => {
    const add = await call('POST', '/api/admin/users', { token, body: { name: 'Colaborador', email: 'colab@test.dev', password: 'clave1234' } });
    expect(add.status).toBe(201);
    const colabToken = await loginAs(call, { email: 'colab@test.dev', password: 'clave1234' });
    expect((await call('GET', '/api/admin/bookings', { token: colabToken })).status).toBe(200);

    const list = await call('GET', '/api/admin/users', { token });
    expect(list.body.users.map((u: { isYou: boolean }) => u.isYou)).toEqual([true, false]);
    const me = list.body.users[0].id;
    expect((await call('DELETE', `/api/admin/users/${me}`, { token })).body.error.code).toBe('CANNOT_DELETE_SELF');

    expect((await call('DELETE', `/api/admin/users/${add.body.user.id}`, { token })).status).toBe(204);
    expect((await call('GET', '/api/admin/bookings', { token: colabToken })).status).toBe(401); // su token deja de servir
  });

  it('cambiar la contraseña exige la actual', async () => {
    expect((await call('POST', '/api/auth/password', { token, body: { current: 'mal', next: 'nueva1234' } })).status).toBe(401);
    expect((await call('POST', '/api/auth/password', { token, body: { current: f.owner.password, next: 'nueva1234' } })).status).toBe(204);
    await loginAs(call, { email: f.owner.email, password: 'nueva1234' });
  });

  it('un negocio no ve ni borra el equipo de otro', async () => {
    const other = await createFixture();
    const otherToken = await loginAs(call, other.owner);
    const theirs = (await call('GET', '/api/admin/users', { token: otherToken })).body.users[0].id;
    expect((await call('DELETE', `/api/admin/users/${theirs}`, { token })).status).toBe(404);
    expect((await call('GET', '/api/admin/users', { token })).body.users).toHaveLength(1);
  });
});
