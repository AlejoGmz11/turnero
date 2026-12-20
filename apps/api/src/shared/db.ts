import pg from 'pg';
import { env } from '../config/env.js';

export const pool = new pg.Pool({
  connectionString: env.DATABASE_URL,
  max: env.DB_POOL_MAX,
  idleTimeoutMillis: 30_000,
});

/** Cliente o pool: lo que aceptan los helpers que pueden correr dentro o fuera de una transacción. */
export type Db = Pick<pg.Pool | pg.PoolClient, 'query'>;
export type Tx = pg.PoolClient;

/**
 * Ejecuta `fn` dentro de una transacción (READ COMMITTED, el default de Postgres).
 *
 * REGLA DE ORO: dentro de `fn` hay que usar SIEMPRE el cliente recibido, nunca
 * `pool.query`. Si una transacción que espera un lock pidiera además otra conexión
 * al pool, con N peticiones concurrentes se podría agotar el pool y bloquear todo.
 */
export async function withTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      /* la conexión pudo haberse cortado; el error original es el que importa */
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function closePool(): Promise<void> {
  await pool.end();
}
