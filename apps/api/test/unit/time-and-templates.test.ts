import { describe, expect, it } from 'vitest';
import { buildReminder, formatLocalWhen } from '../../src/modules/notifications/templates.js';
import { backoffMinutes } from '../../src/modules/notifications/worker.js';
import { maskContact } from '../../src/modules/notifications/providers/mock.provider.js';
import { formatMinutes, isValidTimeZone, localDayBounds, parseTimeToMinutes } from '../../src/shared/time.js';

describe('maskContact (logs del proveedor mock)', () => {
  it('oculta la mayor parte del email y del teléfono', () => {
    expect(maskContact('matias@example.com')).toBe('ma***@example.com');
    expect(maskContact('+5493515550102')).toBe('+549351***102');
    expect(maskContact('123')).toBe('***');
  });
});

describe('shared/time', () => {
  it('parsea horas locales, incluyendo 24:00', () => {
    expect(parseTimeToMinutes('09:30')).toBe(570);
    expect(parseTimeToMinutes('09:30:00')).toBe(570);
    expect(parseTimeToMinutes('24:00:00')).toBe(1440);
    expect(() => parseTimeToMinutes('25:00')).toThrow();
    expect(() => parseTimeToMinutes('9:5')).toThrow();
  });

  it('formatea minutos como HH:MM', () => {
    expect(formatMinutes(570)).toBe('09:30');
    expect(formatMinutes(1440)).toBe('24:00');
  });

  it('valida zonas horarias IANA', () => {
    expect(isValidTimeZone('America/Argentina/Cordoba')).toBe(true);
    expect(isValidTimeZone('Marte/Olympus')).toBe(false);
  });

  it('el día local dura 24 h en Córdoba y 23 h cuando se adelanta el reloj', () => {
    const normal = localDayBounds('2030-05-14', 'America/Argentina/Cordoba');
    expect(normal.end.getTime() - normal.start.getTime()).toBe(24 * 3600_000);
    expect(normal.start.toISOString()).toBe('2030-05-14T03:00:00.000Z'); // medianoche local = 03:00Z

    const dst = localDayBounds('2026-03-08', 'America/New_York');
    expect(dst.end.getTime() - dst.start.getTime()).toBe(23 * 3600_000);
  });
});

describe('notificaciones: texto y reintentos', () => {
  const ctx = {
    kind: 'REMINDER_24H' as const,
    channel: 'EMAIL' as const,
    to: 'ana@example.com',
    customerName: 'Ana',
    businessName: 'Barbería Don Corte',
    resourceName: 'Juan',
    serviceName: 'Corte',
    startAt: new Date('2030-05-17T21:30:00Z'), // 18:30 en Córdoba
    timezone: 'America/Argentina/Cordoba',
    manageUrl: 'http://web.test/manage/abc',
  };

  it('muestra la hora en la zona del negocio, no en UTC', () => {
    expect(formatLocalWhen(ctx.startAt, ctx.timezone)).toBe('viernes 17 de mayo, 18:30');
    const msg = buildReminder(ctx);
    expect(msg.text).toContain('viernes 17 de mayo, 18:30');
    expect(msg.text).not.toContain('21:30');
  });

  it('incluye el link de gestión y los datos del turno', () => {
    const msg = buildReminder(ctx);
    expect(msg.to).toBe('ana@example.com');
    expect(msg.text).toContain('http://web.test/manage/abc');
    expect(msg.text).toContain('Corte');
    expect(msg.text).toContain('Juan');
    expect(msg.subject).toContain('mañana');
    expect(buildReminder({ ...ctx, kind: 'REMINDER_2H' }).subject).toContain('en unas horas');
  });

  it('el backoff es exponencial con tope de 1 hora', () => {
    expect([1, 2, 3, 4].map(backoffMinutes)).toEqual([2, 4, 8, 16]);
    expect(backoffMinutes(20)).toBe(60);
  });
});
