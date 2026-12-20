/**
 * Worker de recordatorios como proceso independiente (útil cuando la API corre con WORKER_ENABLED=false
 * y se quiere escalar/aislar el envío). `npm run worker -w @turnero/api`
 */
import { env } from './config/env.js';
import { closePool } from './shared/db.js';
import { logger } from './shared/logger.js';
import { startWorker } from './modules/notifications/worker.js';

const stop = startWorker(env.WORKER_INTERVAL_MS);
logger.info('Worker de recordatorios iniciado', { intervalMs: env.WORKER_INTERVAL_MS });

const shutdown = async () => {
  stop();
  await closePool();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
