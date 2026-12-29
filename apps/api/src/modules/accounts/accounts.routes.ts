import { Router } from 'express';
import { pool } from '../../shared/db.js';
import { parse, uuidParam } from '../../shared/http.js';
import { loginRateLimit, registerRateLimit } from '../../shared/rate-limit.js';
import { currentBusiness, requireAuth } from '../auth/auth.routes.js';
import { changePasswordSchema, createUserSchema, registerSchema, updateBusinessSchema } from './accounts.schemas.js';
import { changePassword, createUser, deleteUser, listUsers, register, updateBusiness } from './accounts.service.js';

/** Público: alta de un negocio nuevo con su dueño. */
export const registerRouter = Router();

registerRouter.post('/register', registerRateLimit, async (req, res) => {
  res.status(201).json(await register(parse(registerSchema, req.body)));
});

/** Cambiar la propia contraseña (mismo tope que el login: es otra forma de probar contraseñas). */
registerRouter.post('/password', requireAuth, loginRateLimit, async (req, res) => {
  const { current, next } = parse(changePasswordSchema, req.body);
  await changePassword(req.auth!.userId, current, next);
  res.status(204).end();
});

/** Panel (detrás de requireAuth): ajustes del negocio y equipo. */
export const accountsAdminRouter = Router();

accountsAdminRouter.get('/business', async (req, res) => {
  res.json({ business: await currentBusiness(req) });
});

accountsAdminRouter.patch('/business', async (req, res) => {
  const b = await currentBusiness(req);
  res.json({ business: await updateBusiness(pool, b.id, parse(updateBusinessSchema, req.body)) });
});

accountsAdminRouter.get('/users', async (req, res) => {
  const b = await currentBusiness(req);
  res.json({ users: await listUsers(pool, b.id, req.auth!.userId) });
});

accountsAdminRouter.post('/users', async (req, res) => {
  const b = await currentBusiness(req);
  res.status(201).json({ user: await createUser(b.id, parse(createUserSchema, req.body), req.auth!.userId) });
});

accountsAdminRouter.delete('/users/:id', async (req, res) => {
  const b = await currentBusiness(req);
  await deleteUser(b.id, uuidParam(req, 'id'), req.auth!.userId);
  res.status(204).end();
});
