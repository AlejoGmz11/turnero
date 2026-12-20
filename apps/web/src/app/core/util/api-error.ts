import { HttpErrorResponse } from '@angular/common/http';

export interface ApiError {
  status: number;
  code: string;
  message: string;
  details?: unknown;
}

/** Normaliza cualquier fallo de HttpClient al formato de error uniforme de la API. */
export function toApiError(err: unknown): ApiError {
  if (err instanceof HttpErrorResponse) {
    const body = err.error?.error as { code?: string; message?: string; details?: unknown } | undefined;
    if (err.status === 0) return { status: 0, code: 'NETWORK', message: 'No hay conexión con el servidor. Reintentá en unos segundos.' };
    return {
      status: err.status,
      code: body?.code ?? 'UNKNOWN',
      message: body?.message ?? 'Ocurrió un error inesperado.',
      details: body?.details,
    };
  }
  return { status: -1, code: 'UNKNOWN', message: err instanceof Error ? err.message : 'Ocurrió un error inesperado.' };
}

/** Errores que significan "ese horario ya no está": hay que refrescar la disponibilidad. */
const STALE_SLOT_CODES = new Set(['SLOT_TAKEN', 'RESOURCE_BLOCKED', 'IN_THE_PAST', 'OUTSIDE_WORKING_HOURS']);
export const isStaleSlot = (e: ApiError): boolean => e.status === 409 || STALE_SLOT_CODES.has(e.code);

/** Errores transitorios en los que reintentar con la MISMA Idempotency-Key es lo correcto. */
export const isRetryable = (e: ApiError): boolean => e.status === 0 || e.status >= 500;
