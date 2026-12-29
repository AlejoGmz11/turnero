import type { Request, RequestHandler } from 'express';
import { env } from '../config/env.js';
import { AppError } from './errors.js';

interface Window {
  count: number;
  resetAt: number;
}

export interface RateLimitOptions {
  /** Nombre corto para el mensaje de error y para separar contadores entre limitadores. */
  name: string;
  windowMs: number;
  max: number;
  /** Claves a contar para esta petición (p. ej. la IP y el email). Se rechaza si CUALQUIERA supera el tope. */
  keys: (req: Request) => (string | undefined)[];
}

/**
 * Limitador de ventana fija en memoria. Alcanza para una sola instancia de la API; con varias
 * réplicas habría que mover los contadores a Postgres o Redis para que el tope sea global.
 * Responde 429 con `Retry-After`. Se apaga con RATE_LIMIT_ENABLED=false (lo usan los tests de carga).
 */
export function rateLimit(opts: RateLimitOptions): RequestHandler {
  const windows = new Map<string, Window>();

  // Limpieza periódica para que el Map no crezca sin techo con IPs que no vuelven.
  setInterval(() => {
    const now = Date.now();
    for (const [key, w] of windows) if (w.resetAt <= now) windows.delete(key);
  }, opts.windowMs).unref();

  return (req, res, next) => {
    if (!env.RATE_LIMIT_ENABLED) return next();
    const now = Date.now();
    let retryAfterMs = 0;

    for (const raw of opts.keys(req)) {
      if (!raw) continue;
      const key = `${opts.name}:${raw}`;
      let w = windows.get(key);
      if (!w || w.resetAt <= now) {
        w = { count: 0, resetAt: now + opts.windowMs };
        windows.set(key, w);
      }
      w.count += 1;
      if (w.count > opts.max) retryAfterMs = Math.max(retryAfterMs, w.resetAt - now);
    }

    if (retryAfterMs > 0) {
      res.setHeader('Retry-After', String(Math.ceil(retryAfterMs / 1000)));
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
