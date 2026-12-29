import cors from 'cors';
import express, { Router, type Express } from 'express';
import helmet from 'helmet';
import { env } from './config/env.js';
import { pool } from './shared/db.js';
import { errorHandler, notFoundHandler } from './shared/http.js';
import { authRouter, requireAuth } from './modules/auth/auth.routes.js';
import { bookingsAdminRouter } from './modules/bookings/bookings.routes.js';
import { publicRouter } from './modules/bookings/public.routes.js';
import { calendarAdminRouter } from './modules/calendar/calendar.routes.js';
import { metricsAdminRouter } from './modules/metrics/metrics.routes.js';
import { accountsAdminRouter, registerRouter } from './modules/accounts/accounts.routes.js';
import { paymentsRouter } from './modules/payments/payments.routes.js';
import { notificationsAdminRouter } from './modules/notifications/notifications.routes.js';
import { resourcesAdminRouter } from './modules/resources/resources.routes.js';

export function createApp(): Express {
  const app = express();
  app.disable('x-powered-by');
  if (env.TRUST_PROXY > 0) app.set('trust proxy', env.TRUST_PROXY);
  app.use(helmet());
  app.use(cors({ origin: env.CORS_ORIGIN.split(',').map((s) => s.trim()), exposedHeaders: ['Idempotent-Replay'] }));
  app.use(express.json({ limit: '100kb' }));

  app.get('/health', async (_req, res) => {
    await pool.query('SELECT 1');
    res.json({ status: 'ok' });
  });

  // Sin versionado en la URL: la API es de consumo propio (SPA del mismo repo).
  const api = Router();
  api.use('/auth', authRouter);
  api.use('/auth', registerRouter);
  api.use('/public', publicRouter);
  api.use('/payments', paymentsRouter);

  const admin = Router();
  admin.use(requireAuth);
  admin.use('/bookings', bookingsAdminRouter);
  admin.use(resourcesAdminRouter);
  admin.use(calendarAdminRouter);
  admin.use(metricsAdminRouter);
  admin.use(accountsAdminRouter);
  admin.use(notificationsAdminRouter);
  api.use('/admin', admin);

  app.use('/api', api);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
