import { Router } from 'express';
import { DateTime } from 'luxon';
import { z } from 'zod';
import { pool } from '../../shared/db.js';
import { parse } from '../../shared/http.js';
import { currentBusiness } from '../auth/auth.routes.js';
import { getCalendar } from './calendar.service.js';

/** YYYY-MM-DD que además exista en el calendario (2026-02-30 pasa el regex pero no es una fecha). */
export const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato YYYY-MM-DD')
  .refine((s) => DateTime.fromISO(s).isValid, 'La fecha no existe');

const calendarQuery = z.object({
  date: dateSchema,
  days: z.coerce.number().int().min(1).max(31).default(1),
});

export const calendarAdminRouter = Router();

/** Vista de calendario del panel: `?date=2026-03-10&days=7`. */
calendarAdminRouter.get('/calendar', async (req, res) => {
  const business = await currentBusiness(req);
  const q = parse(calendarQuery, req.query);
  res.json(await getCalendar(pool, business, q.date, q.days));
});
