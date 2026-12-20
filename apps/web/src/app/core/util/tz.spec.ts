import { describe, expect, it } from 'vitest';
import { addDaysISO, formatDateLong, formatMoney, formatTime, isoWeekday, localDateOf, localToInstant, minutesOfDay } from './tz';

const CBA = 'America/Argentina/Cordoba'; // UTC-3 todo el año

describe('tz', () => {
  it('muestra la hora local del negocio, no la del navegador', () => {
    expect(formatTime('2030-05-14T13:00:00.000Z', CBA)).toBe('10:00');
    expect(formatTime('2030-05-14T13:00:00.000Z', 'UTC')).toBe('13:00');
  });

  it('calcula la fecha local aunque en UTC ya sea otro día', () => {
    expect(localDateOf('2030-05-15T01:30:00.000Z', CBA)).toBe('2030-05-14'); // 22:30 del 14 en Córdoba
    expect(minutesOfDay('2030-05-15T01:30:00.000Z', CBA)).toBe(22 * 60 + 30);
  });

  it('convierte hora de pared local → instante UTC (ida y vuelta)', () => {
    const d = localToInstant('2030-05-14', '10:00', CBA);
    expect(d.toISOString()).toBe('2030-05-14T13:00:00.000Z');
    expect(formatTime(d.toISOString(), CBA)).toBe('10:00');
  });

  it('respeta el cambio de horario (DST) al convertir', () => {
    // New York adelanta el reloj el 2026-03-08: 09:00 local ya es EDT (UTC-4).
    expect(localToInstant('2026-03-08', '09:00', 'America/New_York').toISOString()).toBe('2026-03-08T13:00:00.000Z');
    expect(localToInstant('2026-03-07', '09:00', 'America/New_York').toISOString()).toBe('2026-03-07T14:00:00.000Z');
  });

  it('suma días sobre fechas locales y calcula el día de la semana ISO', () => {
    expect(addDaysISO('2030-02-27', 2)).toBe('2030-03-01');
    expect(addDaysISO('2030-01-01', -1)).toBe('2029-12-31');
    expect(isoWeekday('2030-05-13')).toBe(1); // lunes
    expect(isoWeekday('2030-05-19')).toBe(7); // domingo
  });

  it('formatea fechas largas y montos en pesos', () => {
    expect(formatDateLong('2030-05-17')).toBe('viernes 17 de mayo');
    expect(formatMoney(2_400_000).replace(/\s/g, ' ')).toContain('24.000');
  });
});
