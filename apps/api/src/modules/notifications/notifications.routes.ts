import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../shared/db.js';
import { parse, uuidParam } from '../../shared/http.js';
import { currentBusiness } from '../auth/auth.routes.js';
import { listNotifications, retryNotification } from './notifications.service.js';
import { processDueNotifications } from './worker.js';

const listQuery = z.object({
  status: z.enum(['PENDING', 'SENT', 'FAILED', 'SKIPPED']).optional(),
  bookingId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export const notificationsAdminRouter = Router();

notificationsAdminRouter.get('/notifications', async (req, res) => {
  const b = await currentBusiness(req);
  res.json({ notifications: await listNotifications(pool, b.id, parse(listQuery, req.query)) });
});

notificationsAdminRouter.post('/notifications/:id/retry', async (req, res) => {
  const b = await currentBusiness(req);
  await retryNotification(b.id, uuidParam(req, 'id'));
  res.status(202).json({ ok: true });
});

/** Dispara un ciclo del worker ahora mismo, solo sobre los recordatorios de ESTE negocio (útil en demos y para diagnosticar). */
notificationsAdminRouter.post('/notifications/run', async (req, res) => {
  const b = await currentBusiness(req);
  res.json({ summary: await processDueNotifications({ businessId: b.id }) });
});
