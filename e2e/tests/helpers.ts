import { expect, type Page } from '@playwright/test';

export const BARBERIA = '/b/barberia-don-corte';
export const OWNER = { email: 'owner@barberia.demo', password: 'demo1234' };

/** Elige servicio, profesional y el primer día con horarios libres. Devuelve el texto del horario elegido. */
export async function pickFirstFreeSlot(page: Page, opts: { service?: string; resource?: string; skipDays?: number } = {}): Promise<string> {
  await page.getByRole('button', { name: new RegExp(`^${opts.service ?? 'Corte'}\\b`, 'i') }).first().click();
  if (opts.resource) await page.getByRole('button', { name: opts.resource, exact: true }).click();
  const days = page.locator('button.day');
  await expect(days.first()).toBeVisible(); // la tira de días aparece recién al elegir el servicio
  const total = await days.count();
  for (let i = opts.skipDays ?? 1; i < total; i++) {
    // Se espera la respuesta de disponibilidad del día nuevo: si no, el "no hay horarios" del día
    // anterior todavía está en pantalla y parece que este también está lleno.
    const loaded = page.waitForResponse((r) => r.url().includes('/availability') && r.ok());
    await days.nth(i).click();
    await loaded;
    const slot = page.locator('button.slot').first();
    const empty = page.getByText('No quedan horarios libres');
    await expect(slot.or(empty)).toBeVisible();
    if (await slot.isVisible()) {
      const label = (await slot.innerText()).trim();
      await slot.click();
      return label;
    }
  }
  throw new Error('No hay ningún día con horarios libres');
}

export async function fillCustomer(page: Page, name: string, phone = '+54 9 351 555 0101'): Promise<void> {
  await page.getByLabel('Nombre y apellido').fill(name);
  await page.getByLabel('Celular (WhatsApp)').fill(phone);
}

export async function loginOwner(page: Page): Promise<void> {
  await page.goto('/admin/login');
  await page.getByLabel('Email').fill(OWNER.email);
  await page.getByLabel('Contraseña').fill(OWNER.password);
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page).toHaveURL(/\/admin\/calendar/);
}
