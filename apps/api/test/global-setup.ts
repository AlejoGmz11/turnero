import pg from 'pg';
import { runMigrations } from '../src/db/migrate.js';

/** Crea la base de tests si no existe y aplica las migraciones (una sola vez por corrida). */
export default async function setup(): Promise<void> {
  const url = new URL(process.env.TEST_DATABASE_URL ?? 'postgres://turnero:turnero@localhost:5433/turnero_test');
  const dbName = url.pathname.slice(1);
  if (!/^[\w]+$/.test(dbName)) throw new Error(`Nombre de base de tests inválido: ${dbName}`);

  const adminUrl = new URL(url);
  adminUrl.pathname = '/postgres';
  const admin = new pg.Client({ connectionString: adminUrl.toString() });
  try {
    await admin.connect();
  } catch (err) {
    throw new Error(`No hay PostgreSQL en ${url.host}. Levantalo con "npm run db:up". (${(err as Error).message})`);
  }
  const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
  if (!exists.rowCount) await admin.query(`CREATE DATABASE ${dbName}`);
  await admin.end();

  await runMigrations(url.toString());
}
