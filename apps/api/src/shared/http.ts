import type { ErrorRequestHandler, RequestHandler, Request } from 'express';
import { z, ZodError } from 'zod';
import { AppError, badRequest } from './errors.js';
import { logger } from './logger.js';

/** Valida `data` contra un schema zod; ante error lanza 400 con el detalle por campo. */
export function parse<S extends z.ZodTypeAny>(schema: S, data: unknown): z.output<S> {
  const result = schema.safeParse(data);
  if (!result.success) throw validationError(result.error);
  return result.data;
}

function validationError(err: ZodError): AppError {
  return badRequest(
    'VALIDATION_ERROR',
    'Los datos enviados no son válidos',
    err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
  );
}

const uuid = z.string().uuid();

/** Lee un parámetro de ruta que debe ser UUID (evita que Postgres tire 22P02 → 500). */
export function uuidParam(req: Request, name: string): string {
  const value = req.params[name];
  const result = uuid.safeParse(value);
  if (!result.success) throw badRequest('INVALID_ID', `El parámetro "${name}" no es un UUID válido`);
  return result.data;
}

export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(new AppError(404, 'ROUTE_NOT_FOUND', `No existe ${req.method} ${req.path}`));
};

/** Middleware central de errores: única puerta de salida de los fallos de la API. */
export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (err instanceof AppError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
    return;
  }
  if (err instanceof ZodError) {
    const e = validationError(err);
    res.status(400).json({ error: { code: e.code, message: e.message, details: e.details } });
    return;
  }
  // JSON malformado / body demasiado grande (body-parser)
  const httpErr = err as { status?: number; type?: string; expose?: boolean };
  if (httpErr.expose && httpErr.status && httpErr.status >= 400 && httpErr.status < 500) {
    res.status(httpErr.status).json({
      error: { code: httpErr.type === 'entity.parse.failed' ? 'INVALID_JSON' : 'BAD_REQUEST', message: 'Solicitud inválida' },
    });
    return;
  }
  // Red de seguridad: si una colisión del constraint llegara hasta acá, sigue siendo 409.
  if ((err as { code?: string }).code === '23P01') {
    res.status(409).json({
      error: { code: 'SLOT_TAKEN', message: 'Ese horario acaba de ser reservado. Elegí otro.' },
    });
    return;
  }
  logger.error('Error no controlado', { method: req.method, path: req.path, err });
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Error interno del servidor' } });
};
