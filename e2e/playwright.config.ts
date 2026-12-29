import { defineConfig, devices } from '@playwright/test';

const WEB = 'http://localhost:4300';
const CI = !!process.env.CI;

/**
 * E2E contra el stack real: Postgres (docker compose / servicio de CI) + API + Angular dev server.
 * Usa puertos propios (3100 y 4300) para no chocar con `npm run dev:*`.
 * En local corre con el Chrome instalado (sin descargar navegadores); en CI, con el Chromium de Playwright.
 */
export default defineConfig({
  testDir: './tests',
  timeout: 45_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: CI ? 1 : 0,
  reporter: CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: WEB,
    locale: 'es-AR',
    timezoneId: 'America/Argentina/Cordoba',
    trace: 'retain-on-failure',
    ...(CI ? {} : { channel: 'chrome' }),
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], ...(CI ? {} : { channel: 'chrome' }) }, testIgnore: /mobile\.spec\.ts/ },
    { name: 'mobile', use: { ...devices['Pixel 7'], ...(CI ? {} : { channel: 'chrome' }) }, testMatch: /mobile\.spec\.ts/ },
  ],
  webServer: [
    { command: 'node start-api.mjs', url: 'http://localhost:3100/health', reuseExistingServer: !CI, timeout: 120_000, stdout: 'pipe' },
    {
      command: 'npx ng serve --port 4300 --proxy-config ../../e2e/proxy.e2e.json',
      cwd: '../apps/web',
      url: WEB,
      reuseExistingServer: !CI,
      timeout: 180_000,
    },
  ],
});
