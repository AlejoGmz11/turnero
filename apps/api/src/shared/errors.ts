/**
 * Error de dominio con semántica HTTP. Los servicios lanzan AppError y el
 * middleware central (shared/http.ts) lo traduce a una respuesta uniforme:
 *   { "error": { "code": "SLOT_TAKEN", "message": "...", "details": ... } }
 *
 * 400 → entrada mal formada     422 → regla de negocio violada
 * 409 → colisión / estado en conflicto     401/403/404 → los habituales
 */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const badRequest = (code: string, message: string, details?: unknown) =>
  new AppError(400, code, message, details);
export const unauthorized = (message = 'Credenciales inválidas o sesión vencida') =>
  new AppError(401, 'UNAUTHORIZED', message);
export const notFound = (code: string, message: string) => new AppError(404, code, message);
export const conflict = (code: string, message: string, details?: unknown) =>
  new AppError(409, code, message, details);
export const unprocessable = (code: string, message: string, details?: unknown) =>
  new AppError(422, code, message, details);

// ── Errores de PostgreSQL que el dominio sabe interpretar ──────────────
interface PgError {
  code?: string;
  constraint?: string;
}

/** 23P01 = exclusion_violation: otro turno activo ocupa el rango pedido. */
export const isExclusionViolation = (err: unknown, constraint?: string): boolean => {
  const e = err as PgError;
  return e?.code === '23P01' && (!constraint || e.constraint === constraint);
};

/**
 * ¿Perdimos una carrera por el horario? Además del 23P01, cuando varias transacciones insertan el
 * mismo rango a la vez SIN lock previo, Postgres puede resolverlo abortando a las perdedoras por
 * deadlock (40P01) o conflicto de serialización (40001). En todos los casos el horario ya lo tiene
 * otro y la base quedó intacta: se informa igual como 409. (Con el lock de recurso de la API
 * este camino no ocurre; es defensa en profundidad.)
 */
export const isRaceLoss = (err: unknown): boolean => {
  const e = err as PgError;
  return (e?.code === '23P01' && e.constraint === 'bookings_no_overlap') || e?.code === '40P01' || e?.code === '40001';
};

/** 23505 = unique_violation. */
export const isUniqueViolation = (err: unknown, constraint?: string): boolean => {
  const e = err as PgError;
  return e?.code === '23505' && (!constraint || e.constraint === constraint);
};
