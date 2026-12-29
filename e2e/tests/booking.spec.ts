import { expect, test } from '@playwright/test';
import { BARBERIA, fillCustomer, pickFirstFreeSlot } from './helpers';

test('un cliente reserva, recibe su ticket y cancela desde el link de gestión', async ({ page }) => {
  await page.goto(BARBERIA);
  await expect(page.getByRole('heading', { name: 'Barbería Don Corte' })).toBeVisible();

  const slot = await pickFirstFreeSlot(page);
  await expect(page.locator('.ticket .big')).toContainText(slot);
  await fillCustomer(page, 'Cliente E2E');
  await page.getByRole('button', { name: 'Confirmar reserva' }).click();

  // Pantalla de éxito: ticket, link copiable y botones de calendario.
  await expect(page.getByText('Turno confirmado')).toBeVisible();
  await expect(page.getByLabel('Link para gestionar tu turno')).toHaveValue(/\/manage\/[\w-]+$/);
  await expect(page.getByRole('link', { name: 'Google Calendar' })).toHaveAttribute('href', /calendar\.google\.com/);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Descargar .ics' }).click();
  expect((await download).suggestedFilename()).toBe('turno-barberia-don-corte.ics');

  // Autogestión: cancelar el turno libera el horario.
  await page.getByRole('link', { name: 'Ver mi turno' }).click();
  await expect(page.getByRole('heading', { name: /Tu turno en Barbería Don Corte/i })).toBeVisible();
  await page.getByRole('button', { name: 'Cancelar turno' }).click();
  await page.getByRole('button', { name: 'Sí, cancelar' }).click();
  await expect(page.getByText('Este turno fue cancelado')).toBeVisible();
});

test('la carrera por el mismo horario: uno gana y el otro ve el aviso y la grilla actualizada', async ({ browser }) => {
  // Dos personas, dos navegadores independientes, el mismo horario elegido.
  const [ctxA, ctxB] = await Promise.all([browser.newContext(), browser.newContext()]);
  const [a, b] = await Promise.all([ctxA.newPage(), ctxB.newPage()]);
  await Promise.all([a.goto(BARBERIA), b.goto(BARBERIA)]);

  const slot = await pickFirstFreeSlot(a, { resource: 'Marcos', skipDays: 3 });
  const slotB = await pickFirstFreeSlot(b, { resource: 'Marcos', skipDays: 3 });
  expect(slotB).toBe(slot);
  await fillCustomer(a, 'Llega Primero', '+54 9 351 555 0201');
  await fillCustomer(b, 'Llega Segundo', '+54 9 351 555 0202');

  await a.getByRole('button', { name: 'Confirmar reserva' }).click();
  await expect(a.getByText('Turno confirmado')).toBeVisible();

  await b.getByRole('button', { name: 'Confirmar reserva' }).click();
  await expect(b.getByText('Ese horario se acaba de ocupar')).toBeVisible();
  // El horario perdido ya no se ofrece.
  await expect(b.locator('button.slot', { hasText: new RegExp(`^${slot}$`) })).toHaveCount(0);

  await Promise.all([ctxA.close(), ctxB.close()]);
});
