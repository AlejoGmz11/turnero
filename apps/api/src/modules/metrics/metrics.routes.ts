import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../shared/db.js';
import { parse } from '../../shared/http.js';
import { currentBusiness } from '../auth/auth.routes.js';
import { dateSchema } from '../calendar/calendar.routes.js';
import { getMetrics } from './metrics.service.js';

const metricsQuery = z.object({
  from: dateSchema,
  days: z.coerce.number().int().min(1).max(120).default(30),
});

export const metricsAdminRouter = Router();

/** Métricas del negocio: `?from=2026-12-01&days=30` (días locales del negocio). */
metricsAdminRouter.get('/metrics', async (req, res) => {
  const business = await currentBusiness(req);
  const q = parse(metricsQuery, req.query);
  res.json(await getMetrics(pool, business, q.from, q.days));
});
