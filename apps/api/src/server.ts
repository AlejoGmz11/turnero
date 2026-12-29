import { createApp } from './app.js';
import { env } from './config/env.js';
import { runMigrations } from './db/migrate.js';
import { closePool } from './shared/db.js';
import { logger } from './shared/logger.js';
import { startWorker } from './modules/notifications/worker.js';
import { seedDemo, topUpDemoBookings } from './db/demo.js';

if (env.AUTO_MIGRATE) {
  const applied = await runMigrations(env.DATABASE_URL);
  if (applied.length) logger.info('Migraciones aplicadas', { applied });
}

if (env.DEMO_MODE) {
  await seedDemo();
  await topUpDemoBookings();
  setInterval(() => topUpDemoBookings().catch((err) => logger.error('No se pudo reponer la demo', { err })), 6 * 3600_000).unref();
}

const server = createApp().listen(env.PORT, () => {
  logger.info(`API escuchando en http://localhost:${env.PORT}`, { env: env.NODE_ENV });
});

const stopWorker = env.WORKER_ENABLED ? startWorker() : undefined;

// Apagado ordenado: dejar de aceptar conexiones, cortar el worker y cerrar el pool.
const shutdown = (signal: string) => {
  logger.info(`${signal} recibido, cerrando…`);
  stopWorker?.();
  server.close(async () => {
    await closePool();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
