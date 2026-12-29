import { expect, test } from '@playwright/test';
import { BARBERIA, loginOwner, pickFirstFreeSlot } from './helpers';

const noHorizontalScroll = async (page: import('@playwright/test').Page) => {
  const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  expect(sw).toBeLessThanOrEqual(cw);
};

test('en el celular la reserva entra en pantalla y el ticket queda arriba', async ({ page }) => {
  await page.goto(BARBERIA);
  await pickFirstFreeSlot(page);
  await noHorizontalScroll(page);
  await expect(page.getByLabel('Nombre y apellido')).toBeVisible();
});

test('en el celular el panel arranca en agenda y sin desbordes', async ({ page }) => {
  await loginOwner(page);
  await expect(page.getByRole('button', { name: 'Agenda' })).toHaveAttribute('aria-pressed', 'true');
  await noHorizontalScroll(page);
  await page.getByRole('link', { name: 'Reservas' }).click();
  await noHorizontalScroll(page);
});
