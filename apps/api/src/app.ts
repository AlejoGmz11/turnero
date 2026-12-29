import path from 'node:path';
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
  // Misma CSP que nginx.conf.template: sirve tanto para la API como para la SPA cuando la sirve este proceso.
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:'],
          fontSrc: ["'self'"],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          frameAncestors: ["'none'"],
          formAction: ["'self'"],
          // HTTPS lo resuelve el proxy de la plataforma; forzarlo acá rompería `docker run` en http://localhost.
          upgradeInsecureRequests: null,
        },
      },
      referrerPolicy: { policy: 'no-referrer' },
    }),
  );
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

  // Un solo servicio (p. ej. Render free): la misma API sirve la SPA compilada. Los assets llevan hash
  // en el nombre (caché larga); cualquier otra ruta que no sea /api devuelve index.html (ruteo de Angular).
  if (env.STATIC_DIR) {
    const dir = path.resolve(env.STATIC_DIR);
    app.use(express.static(dir, { index: false, maxAge: '1y', immutable: true }));
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(dir, 'index.html'));
    });
  }

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
