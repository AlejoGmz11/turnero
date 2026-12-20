/**
 * Clave para el header `Idempotency-Key`. `crypto.randomUUID()` solo existe en contexto seguro
 * (HTTPS o localhost); `crypto.getRandomValues()` existe siempre, así que sirve de respaldo
 * si la app se sirve por HTTP en una IP de la red local.
 */
export function newIdempotencyKey(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
