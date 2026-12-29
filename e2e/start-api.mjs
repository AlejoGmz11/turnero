// Levanta la API para los e2e sobre una base PROPIA (turnero_e2e), recreada en cada corrida y con el seed
// de demo. Así los e2e nunca tocan la base de desarrollo y siempre arrancan del mismo estado.
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const apiDir = fileURLToPath(new URL('../apps/api/', import.meta.url));
const url = new URL(process.env.E2E_DATABASE_URL ?? 'postgres://turnero:turnero@localhost:5433/turnero_e2e');
const dbName = url.pathname.slice(1);
if (!/^\w+$/.test(dbName)) throw new Error(`Nombre de base inválido: ${dbName}`);

const admin = new pg.Client({ connectionString: Object.assign(new URL(url), { pathname: '/postgres' }).toString() });
await admin.connect();
await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
await admin.query(`CREATE DATABASE ${dbName}`);
await admin.end();

const env = {
  ...process.env,
  NODE_ENV: 'development',
  PORT: process.env.E2E_API_PORT ?? '3100',
  DATABASE_URL: url.toString(),
  PUBLIC_WEB_URL: process.env.E2E_WEB_URL ?? 'http://localhost:4300',
  CORS_ORIGIN: process.env.E2E_WEB_URL ?? 'http://localhost:4300',
  WORKER_ENABLED: 'false',
  // Los e2e reservan muchas veces desde la misma IP; el limitador tiene sus propios tests.
  RATE_LIMIT_ENABLED: 'false',
  JWT_SECRET: 'e2e-secret-e2e-secret-e2e-secret',
};

const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const seed = spawnSync(npx, ['tsx', 'src/db/seed.ts'], { cwd: apiDir, env, stdio: 'inherit', shell: process.platform === 'win32' });
if (seed.status !== 0) process.exit(seed.status ?? 1);

const api = spawn(npx, ['tsx', 'src/server.ts'], { cwd: apiDir, env, stdio: 'inherit', shell: process.platform === 'win32' });
const stop = () => api.kill();
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
api.on('exit', (code) => process.exit(code ?? 0));
