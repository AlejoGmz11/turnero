import { expect, test } from '@playwright/test';
import { loginOwner } from './helpers';

test('el dueño entra al panel, ve el calendario, las métricas y cambia de tema', async ({ page }) => {
  await loginOwner(page);
  await expect(page.getByRole('columnheader').or(page.locator('.col-head')).first()).toBeVisible();

  await page.getByRole('link', { name: 'Métricas' }).click();
  await expect(page.getByRole('heading', { name: 'Métricas' })).toBeVisible();
  await page.getByRole('button', { name: 'Próximos 7' }).click();
  await expect(page.locator('.kpi.hero .v')).toHaveText(/\d+ %/);
  await page.getByRole('button', { name: 'Ver tabla' }).click();
  await expect(page.locator('table.table tbody tr')).toHaveCount(7);

  const html = page.locator('html');
  const before = await html.getAttribute('data-theme');
  await page.locator('app-theme-toggle button').click();
  await expect(html).not.toHaveAttribute('data-theme', before!);
});

test('un negocio nuevo se registra y ya tiene su página de reservas', async ({ page }) => {
  const stamp = Date.now();
  await page.goto('/registro');
  await page.getByRole('button', { name: /Canchas/ }).click();
  await page.getByLabel('Nombre del negocio').fill(`Complejo E2E ${stamp}`);
  await page.getByLabel('Tu nombre').fill('Dueña E2E');
  await page.getByLabel('Email').fill(`e2e-${stamp}@test.dev`);
  await page.getByLabel('Contraseña').fill('e2eclave123');
  await page.getByRole('button', { name: 'Crear mi página de reservas' }).click();

  await expect(page.getByText('¡Tu negocio ya está online!')).toBeVisible();
  await page.goto(`/b/complejo-e2e-${stamp}`);
  await expect(page.getByRole('heading', { name: `Complejo E2E ${stamp}` })).toBeVisible();
  await expect(page.getByRole('button', { name: /Turno de 1 hora/ })).toBeVisible();
});
