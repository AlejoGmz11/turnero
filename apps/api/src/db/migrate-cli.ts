import { env } from '../config/env.js';
import { runMigrations } from './migrate.js';

const applied = await runMigrations(env.DATABASE_URL);
console.log(applied.length ? `Migraciones aplicadas: ${applied.join(', ')}` : 'La base ya está al día.');
