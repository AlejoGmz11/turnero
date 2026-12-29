import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env.js';
import type { Db } from '../../shared/db.js';
import { unauthorized } from '../../shared/errors.js';

export interface AuthContext {
  userId: string;
  businessId: string;
}

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  business: { id: string; slug: string; name: string; kind: string; timezone: string };
}

interface UserRow {
  id: string;
  name: string;
  email: string;
  password_hash: string;
  business_id: string;
  slug: string;
  business_name: string;
  kind: string;
  timezone: string;
}

const USER_SELECT = `
  SELECT u.id, u.name, u.email, u.password_hash, u.business_id, b.slug, b.name AS business_name, b.kind, b.timezone
  FROM users u JOIN businesses b ON b.id = u.business_id`;

const toSessionUser = (r: UserRow): SessionUser => ({
  id: r.id,
  name: r.name,
  email: r.email,
  business: { id: r.business_id, slug: r.slug, name: r.business_name, kind: r.kind, timezone: r.timezone },
});

// Hash válido de una contraseña cualquiera: se compara igual cuando el email no existe,
// para que el tiempo de respuesta no revele qué emails están registrados.
const DUMMY_HASH = bcrypt.hashSync('no-such-user', 8);

export async function login(db: Db, email: string, password: string): Promise<{ token: string; user: SessionUser }> {
  const { rows } = await db.query<UserRow>(`${USER_SELECT} WHERE lower(u.email) = lower($1)`, [email]);
  const user = rows[0];
  const ok = await bcrypt.compare(password, user?.password_hash ?? DUMMY_HASH);
  if (!user || !ok) throw unauthorized('Email o contraseña incorrectos');

  return { token: issueToken(user.id, user.business_id), user: toSessionUser(user) };
}

/** JWT del panel: `sub` = usuario, `bid` = negocio. Lo usan el login y el alta de cuenta. */
export function issueToken(userId: string, businessId: string): string {
  return jwt.sign({ bid: businessId }, env.JWT_SECRET, {
    subject: userId,
    expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'],
  });
}

export function verifyToken(token: string): AuthContext {
  try {
    const payload = jwt.verify(token, env.JWT_SECRET) as jwt.JwtPayload & { bid?: string };
    if (!payload.sub || !payload.bid) throw new Error('payload incompleto');
    return { userId: payload.sub, businessId: payload.bid };
  } catch {
    throw unauthorized();
  }
}

export async function getSessionUser(db: Db, userId: string): Promise<SessionUser> {
  const { rows } = await db.query<UserRow>(`${USER_SELECT} WHERE u.id = $1`, [userId]);
  if (!rows[0]) throw unauthorized();
  return toSessionUser(rows[0]);
}
