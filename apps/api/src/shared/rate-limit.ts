import type { Request, RequestHandler } from 'express';
import { env } from '../config/env.js';
import { pool } from './db.js';
import { AppError } from './errors.js';
import { logger } from './logger.js';

export interface RateLimitOptions {
  /** Nombre corto para separar contadores entre limitadores. */
  name: string;
  windowMs: number;
  max: number;
  /** Claves a contar para esta petición (p. ej. la IP y el email). Se rechaza si CUALQUIERA supera el tope. */
  keys: (req: Request) => (string | undefined)[];
}

/** Suma 1 a cada clave y devuelve, por clave, cuántas lleva en su ventana y cuándo vence. */
export interface RateLimitStore {
  hit(keys: string[], windowMs: number): Promise<{ count: number; resetAt: number }[]>;
}

/** En memoria: rápido y sin dependencias, pero cada réplica cuenta por su lado. */
export class MemoryStore implements RateLimitStore {
  private readonly windows = new Map<string, { count: number; resetAt: number }>();
  private lastSweep = Date.now();

  async hit(keys: string[], windowMs: number): Promise<{ count: number; resetAt: number }[]> {
    const now = Date.now();
    // Limpieza ocasional para que el Map no crezca sin techo con IPs que no vuelven.
    if (now - this.lastSweep > 60_000) {
      for (const [k, w] of this.windows) if (w.resetAt <= now) this.windows.delete(k);
      this.lastSweep = now;
    }
    return keys.map((key) => {
      let w = this.windows.get(key);
      if (!w || w.resetAt <= now) {
        w = { count: 0, resetAt: now + windowMs };
        this.windows.set(key, w);
      }
      w.count += 1;
      return { ...w };
    });
  }
}

/**
 * En Postgres: el tope es GLOBAL aunque haya varias réplicas detrás de un balanceador.
 * Un solo INSERT … ON CONFLICT por request, atómico: dos requests simultáneas sobre la misma
 * clave se ordenan por el lock de fila del upsert, así el contador nunca pierde incrementos.
 * Si la ventana venció, el mismo upsert la reinicia.
 */
export class PostgresStore implements RateLimitStore {
  private lastSweep = 0;

  async hit(keys: string[], windowMs: number): Promise<{ count: number; resetAt: number }[]> {
    const { rows } = await pool.query<{ key: string; count: number; reset_at: Date }>(
      `INSERT INTO rate_limit_counters AS c (key, count, reset_at)
       SELECT k, 1, now() + make_interval(secs => $2::double precision / 1000) FROM unnest($1::text[]) AS k
       ON CONFLICT (key) DO UPDATE SET
         count    = CASE WHEN c.reset_at <= now() THEN 1 ELSE c.count + 1 END,
         reset_at = CASE WHEN c.reset_at <= now() THEN EXCLUDED.reset_at ELSE c.reset_at END
       RETURNING key, count, reset_at`,
      [keys, windowMs],
    );
    this.sweep();
    const byKey = new Map(rows.map((r) => [r.key, { count: r.count, resetAt: r.reset_at.getTime() }]));
    return keys.map((k) => byKey.get(k)!);
  }

  /** Cada tanto se borran las ventanas vencidas (sin esperar el resultado). */
  private sweep(): void {
    const now = Date.now();
    if (now - this.lastSweep < 10 * 60_000) return;
    this.lastSweep = now;
    pool.query("DELETE FROM rate_limit_counters WHERE reset_at < now() - interval '1 hour'").catch((err) => logger.warn('No se pudieron limpiar los contadores de rate limit', { err }));
  }
}

let store: RateLimitStore | undefined;
const getStore = (): RateLimitStore => (store ??= env.RATE_LIMIT_STORE === 'memory' ? new MemoryStore() : new PostgresStore());
/** Solo para tests. */
export const setRateLimitStoreForTesting = (s: RateLimitStore | undefined): void => {
  store = s;
};

/**
 * Limitador de ventana fija. Responde 429 con `Retry-After`. Se apaga con RATE_LIMIT_ENABLED=false
 * (lo usan los tests de carga). Si el contador no está disponible (la base se cayó), deja pasar y lo
 * registra: un limitador caído no debería tirar abajo el login.
 */
export function rateLimit(opts: RateLimitOptions): RequestHandler {
  return async (req, res, next) => {
    if (!env.RATE_LIMIT_ENABLED) return next();
    const keys = [...new Set(opts.keys(req).filter((k): k is string => !!k))].map((k) => `${opts.name}:${k}`);
    if (keys.length === 0) return next();

    let results: { count: number; resetAt: number }[];
    try {
      results = await getStore().hit(keys, opts.windowMs);
    } catch (err) {
      logger.warn('Rate limit no disponible, se deja pasar la request', { limiter: opts.name, err });
      return next();
    }
    const now = Date.now();
    const over = results.filter((r) => r.count > opts.max);
    if (over.length) {
      const retryAfterMs = Math.max(...over.map((r) => r.resetAt - now));
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil(retryAfterMs / 1000))));
      throw new AppError(429, 'TOO_MANY_REQUESTS', 'Demasiados intentos. Esperá unos minutos y volvé a probar.');
    }
    next();
  };
}

const lower = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().toLowerCase() : undefined);
const MINUTE = 60_000;

/** Login: 10 intentos cada 15 min por IP y por email (frena la fuerza bruta aunque el atacante rote IPs). */
export const loginRateLimit = rateLimit({
  name: 'login',
  windowMs: 15 * MINUTE,
  max: 10,
  keys: (req) => [`ip:${req.ip}`, lower(req.body?.email) && `email:${lower(req.body?.email)}`],
});

/**
 * Reserva pública: 10 por hora por IP y 5 por hora por email o teléfono. Evita que un script ocupe
 * toda la agenda de un negocio o use los recordatorios para escribirle a desconocidos.
 */
export const publicBookingRateLimit = rateLimit({
  name: 'booking',
  windowMs: 60 * MINUTE,
  max: 10,
  keys: (req) => [`ip:${req.ip}`],
});

export const bookingContactRateLimit = rateLimit({
  name: 'booking-contact',
  windowMs: 60 * MINUTE,
  max: 5,
  keys: (req) => {
    const c = req.body?.customer;
    const phone = typeof c?.phone === 'string' ? c.phone.replace(/[^\d]/g, '') : undefined;
    return [lower(c?.email) && `email:${lower(c?.email)}`, phone ? `phone:${phone}` : undefined];
  },
});

/** Alta de cuentas: 5 por hora por IP (evita la creación masiva de negocios basura). */
export const registerRateLimit = rateLimit({
  name: 'register',
  windowMs: 60 * MINUTE,
  max: 5,
  keys: (req) => [`ip:${req.ip}`],
});
