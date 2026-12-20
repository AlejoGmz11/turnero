import { defineConfig } from 'vitest/config';

// Los tests de integración y concurrencia corren contra un PostgreSQL REAL (no mocks):
// el constraint de exclusión es lo que se quiere probar. `npm run db:up` levanta la base.
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://turnero:turnero@localhost:5433/turnero_test';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    globalSetup: ['./test/global-setup.ts'],
    // Todos los archivos comparten una base: se ejecutan de a uno.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: TEST_DATABASE_URL,
      TEST_DATABASE_URL,
      JWT_SECRET: 'test-secret-test-secret-test',
      DB_POOL_MAX: '40',
      WORKER_ENABLED: 'false',
      // Los tests de concurrencia disparan decenas de reservas desde la misma IP; el limitador tiene su propio test.
      RATE_LIMIT_ENABLED: 'false',
      EMAIL_PROVIDER: 'mock',
      WHATSAPP_PROVIDER: 'mock',
      NOTIFICATION_MAX_ATTEMPTS: '3',
      PUBLIC_WEB_URL: 'http://web.test',
    },
  },
});
