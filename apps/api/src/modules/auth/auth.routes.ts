import type { NextFunction, Request, Response } from 'express';
import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../shared/db.js';
import { unauthorized } from '../../shared/errors.js';
import { parse } from '../../shared/http.js';
import { loginRateLimit } from '../../shared/rate-limit.js';
import { findBusinessById, type Business } from '../business/business.repo.js';
import { getSessionUser, login, verifyToken, type AuthContext } from './auth.service.js';

declare module 'express-serve-static-core' {
  interface Request {
    auth?: AuthContext;
  }
}

/** Exige `Authorization: Bearer <jwt>` y deja el contexto (usuario + negocio) en `req.auth`. */
export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  const header = req.header('authorization');
  if (!header?.startsWith('Bearer ')) throw unauthorized();
  req.auth = verifyToken(header.slice(7));
  next();
}

/**
 * Negocio del usuario autenticado. Todo el panel opera siempre dentro de ESTE negocio (multi-tenant).
 * Verifica además que el usuario siga existiendo y perteneciendo al negocio: un JWT de un usuario borrado
 * deja de servir en el acto, sin esperar a que venza.
 */
export async function currentBusiness(req: Request): Promise<Business> {
  const { rows } = await pool.query('SELECT 1 FROM users WHERE id = $1 AND business_id = $2', [req.auth!.userId, req.auth!.businessId]);
  if (!rows[0]) throw unauthorized();
  return findBusinessById(pool, req.auth!.businessId);
}

const loginSchema = z.object({
  email: z.string().trim().email().max(160),
  password: z.string().min(1).max(200),
});

export const authRouter = Router();

authRouter.post('/login', loginRateLimit, async (req, res) => {
  const body = parse(loginSchema, req.body);
  res.json(await login(pool, body.email, body.password));
});

authRouter.get('/me', requireAuth, async (req, res) => {
  res.json({ user: await getSessionUser(pool, req.auth!.userId) });
});
