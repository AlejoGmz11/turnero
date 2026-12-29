import bcrypt from 'bcryptjs';
import type { Db } from '../../shared/db.js';
import { pool, withTransaction } from '../../shared/db.js';
import { conflict, isUniqueViolation, notFound, unauthorized, unprocessable } from '../../shared/errors.js';
import { issueToken, type SessionUser, getSessionUser } from '../auth/auth.service.js';
import { findBusinessById, type Business } from '../business/business.repo.js';
import type { BUSINESS_KINDS } from './accounts.schemas.js';

type Kind = (typeof BUSINESS_KINDS)[number];
const BCRYPT_ROUNDS = 10;

/** "Barbería Don Corte!" → "barberia-don-corte" */
export function slugify(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
    .replace(/-+$/g, '');
}

/**
 * Punto de partida según el rubro: un servicio, un recurso y horarios típicos. El dueño entra al
 * panel y ya puede recibir reservas; después ajusta todo desde "Recursos".
 */
const STARTERS: Record<Kind, { stepMinutes: number; autoConfirm: boolean; service: { name: string; minutes: number }; resource: string; hours: { weekdays: number[]; from: string; to: string }[] }> = {
  futbol5: {
    stepMinutes: 60,
    autoConfirm: false,
    service: { name: 'Turno de 1 hora', minutes: 60 },
    resource: 'Cancha 1',
    hours: [
      { weekdays: [1, 2, 3, 4, 5], from: '16:00', to: '24:00' },
      { weekdays: [6, 7], from: '10:00', to: '24:00' },
    ],
  },
  barberia: {
    stepMinutes: 15,
    autoConfirm: true,
    service: { name: 'Corte', minutes: 30 },
    resource: 'Profesional 1',
    hours: [
      { weekdays: [2, 3, 4, 5, 6], from: '09:00', to: '13:00' },
      { weekdays: [2, 3, 4, 5, 6], from: '15:00', to: '20:00' },
    ],
  },
  peluqueria: {
    stepMinutes: 15,
    autoConfirm: true,
    service: { name: 'Corte y peinado', minutes: 45 },
    resource: 'Profesional 1',
    hours: [{ weekdays: [2, 3, 4, 5, 6], from: '09:00', to: '19:00' }],
  },
  otro: {
    stepMinutes: 30,
    autoConfirm: true,
    service: { name: 'Turno', minutes: 30 },
    resource: 'Agenda 1',
    hours: [{ weekdays: [1, 2, 3, 4, 5], from: '09:00', to: '18:00' }],
  },
};

export interface RegisterInput {
  businessName: string;
  slug?: string;
  kind: Kind;
  timezone: string;
  ownerName: string;
  email: string;
  password: string;
}

/** Alta de negocio + dueño en una sola transacción. Devuelve la sesión ya iniciada. */
export async function register(input: RegisterInput): Promise<{ token: string; user: SessionUser }> {
  const slug = input.slug ?? slugify(input.businessName);
  if (slug.length < 3) throw unprocessable('INVALID_SLUG', 'Elegí una dirección web de al menos 3 letras o números');
  const starter = STARTERS[input.kind];
  const hash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);

  try {
    const { userId, businessId } = await withTransaction(async (tx) => {
      const biz = await tx.query<{ id: string }>(
        `INSERT INTO businesses (slug, name, kind, timezone, slot_step_minutes, auto_confirm) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [slug, input.businessName, input.kind, input.timezone, starter.stepMinutes, starter.autoConfirm],
      );
      const businessId = biz.rows[0]!.id;
      const user = await tx.query<{ id: string }>('INSERT INTO users (business_id, email, password_hash, name) VALUES ($1, $2, $3, $4) RETURNING id', [
        businessId,
        input.email,
        hash,
        input.ownerName,
      ]);
      const svc = await tx.query<{ id: string }>('INSERT INTO services (business_id, name, duration_minutes) VALUES ($1, $2, $3) RETURNING id', [
        businessId,
        starter.service.name,
        starter.service.minutes,
      ]);
      const res = await tx.query<{ id: string }>('INSERT INTO resources (business_id, name, position) VALUES ($1, $2, 0) RETURNING id', [businessId, starter.resource]);
      await tx.query('INSERT INTO resource_services (resource_id, service_id) VALUES ($1, $2)', [res.rows[0]!.id, svc.rows[0]!.id]);
      for (const h of starter.hours) {
        await tx.query(
          `INSERT INTO availability_rules (resource_id, weekday, start_time, end_time) SELECT $1, unnest($2::smallint[]), $3, $4`,
          [res.rows[0]!.id, h.weekdays, h.from, h.to],
        );
      }
      return { userId: user.rows[0]!.id, businessId };
    });
    return { token: issueToken(userId, businessId), user: await getSessionUser(pool, userId) };
  } catch (err) {
    if (isUniqueViolation(err, 'businesses_slug_key')) throw conflict('SLUG_TAKEN', `La dirección "${slug}" ya está en uso. Probá con otra.`, { slug });
    if (isUniqueViolation(err, 'users_email_uidx')) throw conflict('EMAIL_TAKEN', 'Ya hay una cuenta con ese email. Ingresá con tu contraseña.');
    throw err;
  }
}

// ── Ajustes del negocio ────────────────────────────────────────
export interface BusinessPatch {
  name?: string;
  kind?: Kind;
  timezone?: string;
  slotStepMinutes?: number;
  autoConfirm?: boolean;
  minLeadMinutes?: number;
  maxAdvanceDays?: number;
  cancelLimitHours?: number;
}

const COLUMNS: Record<keyof BusinessPatch, string> = {
  name: 'name',
  kind: 'kind',
  timezone: 'timezone',
  slotStepMinutes: 'slot_step_minutes',
  autoConfirm: 'auto_confirm',
  minLeadMinutes: 'min_lead_minutes',
  maxAdvanceDays: 'max_advance_days',
  cancelLimitHours: 'cancel_limit_hours',
};

/**
 * Las columnas salen de una lista fija (nunca del body), y los valores van parametrizados.
 * Cambiar la grilla o la zona horaria no mueve turnos existentes: solo afecta las reservas nuevas.
 */
export async function updateBusiness(db: Db, businessId: string, patch: BusinessPatch): Promise<Business> {
  const entries = (Object.keys(COLUMNS) as (keyof BusinessPatch)[]).filter((k) => patch[k] !== undefined);
  if (entries.length) {
    const sets = entries.map((k, i) => `${COLUMNS[k]} = $${i + 2}`).join(', ');
    await db.query(`UPDATE businesses SET ${sets} WHERE id = $1`, [businessId, ...entries.map((k) => patch[k])]);
  }
  return findBusinessById(db, businessId);
}

// ── Equipo ─────────────────────────────────────────────────────
export interface TeamMember {
  id: string;
  name: string;
  email: string;
  createdAt: string;
  isYou: boolean;
}

export async function listUsers(db: Db, businessId: string, me: string): Promise<TeamMember[]> {
  const { rows } = await db.query<{ id: string; name: string; email: string; created_at: Date }>(
    'SELECT id, name, email, created_at FROM users WHERE business_id = $1 ORDER BY created_at',
    [businessId],
  );
  return rows.map((r) => ({ id: r.id, name: r.name, email: r.email, createdAt: r.created_at.toISOString(), isYou: r.id === me }));
}

export async function createUser(businessId: string, input: { name: string; email: string; password: string }, me: string): Promise<TeamMember> {
  const hash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);
  try {
    const { rows } = await pool.query<{ id: string }>('INSERT INTO users (business_id, email, password_hash, name) VALUES ($1, $2, $3, $4) RETURNING id', [
      businessId,
      input.email,
      hash,
      input.name,
    ]);
    return (await listUsers(pool, businessId, me)).find((u) => u.id === rows[0]!.id)!;
  } catch (err) {
    if (isUniqueViolation(err, 'users_email_uidx')) throw conflict('EMAIL_TAKEN', 'Ese email ya tiene una cuenta.');
    throw err;
  }
}

/**
 * Baja de un usuario del equipo. No se puede borrar a uno mismo (para no quedarse afuera), y el
 * DELETE se condiciona a que quede otro usuario: dos bajas simultáneas no pueden dejar al negocio sin nadie.
 */
export async function deleteUser(businessId: string, userId: string, me: string): Promise<void> {
  if (userId === me) throw unprocessable('CANNOT_DELETE_SELF', 'No podés borrar tu propio usuario.');
  await withTransaction(async (tx) => {
    // Lock del negocio: serializa las bajas concurrentes del mismo equipo.
    await tx.query('SELECT 1 FROM businesses WHERE id = $1 FOR UPDATE', [businessId]);
    const { rowCount } = await tx.query(
      `DELETE FROM users WHERE id = $1 AND business_id = $2 AND (SELECT count(*) FROM users WHERE business_id = $2) > 1`,
      [userId, businessId],
    );
    if (!rowCount) throw notFound('USER_NOT_FOUND', 'El usuario no existe');
  });
}

export async function changePassword(userId: string, current: string, next: string): Promise<void> {
  const { rows } = await pool.query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', [userId]);
  if (!rows[0] || !(await bcrypt.compare(current, rows[0].password_hash))) throw unauthorized('La contraseña actual no es correcta');
  await pool.query('UPDATE users SET password_hash = $2 WHERE id = $1', [userId, await bcrypt.hash(next, BCRYPT_ROUNDS)]);
}
