import { env } from '../config/env.js';
import { closePool } from '../shared/db.js';
import { DEMO_PASSWORD, seedDemo } from './demo.js';
import { runMigrations } from './migrate.js';

/**
 * `npm run seed`: migra y carga los datos de demo (un complejo de fútbol 5 y una barbería).
 * Idempotente: si un negocio ya existe, lo saltea.
 */
await runMigrations(env.DATABASE_URL);
await seedDemo();
await closePool();
console.log(`\nListo. Ingresá al panel con owner@futbol5.demo u owner@barberia.demo (contraseña: ${DEMO_PASSWORD}).`);
