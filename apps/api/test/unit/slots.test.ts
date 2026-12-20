import { describe, expect, it } from 'vitest';
import { generateSlots } from '../../src/modules/calendar/slots.js';

const TZ = 'America/Argentina/Cordoba'; // UTC-3 todo el año
const hhmm = (d: Date) => d.toISOString().slice(11, 16);

describe('generateSlots', () => {
  const base = { date: '2030-05-14', timezone: TZ, windows: [{ startMinute: 9 * 60, endMinute: 12 * 60 }], durationMinutes: 60, stepMinutes: 30 };

  it('genera la grilla dentro de la franja y convierte la hora local a UTC', () => {
    const slots = generateSlots(base);
    // 09:00–12:00 locales con turnos de 60 min cada 30: 09:00, 09:30, 10:00, 10:30, 11:00
    expect(slots).toHaveLength(5);
    expect(hhmm(slots[0]!.startAt)).toBe('12:00'); // 09:00 en UTC-3 = 12:00Z
    expect(hhmm(slots[4]!.endAt)).toBe('15:00'); // 12:00 local
  });

  it('no ofrece turnos que terminan después del cierre', () => {
    const slots = generateSlots({ ...base, durationMinutes: 90 });
    expect(slots.at(-1)!.endAt.toISOString()).toBe('2030-05-14T15:00:00.000Z');
    expect(slots).toHaveLength(4); // 09:00, 09:30, 10:00, 10:30
  });

  it('devuelve vacío si el servicio no entra en la franja o no hay franjas', () => {
    expect(generateSlots({ ...base, durationMinutes: 240 })).toEqual([]);
    expect(generateSlots({ ...base, windows: [] })).toEqual([]);
  });

  it('descarta slots que se solapan con turnos o bloqueos', () => {
    const busy = [{ start: new Date('2030-05-14T13:00:00Z'), end: new Date('2030-05-14T14:00:00Z') }]; // 10:00–11:00 local
    const starts = generateSlots({ ...base, busy }).map((s) => hhmm(s.startAt));
    // Quedan solo los que no tocan 10:00–11:00: 09:00 (termina 10:00) y 11:00 (arranca 11:00)
    expect(starts).toEqual(['12:00', '14:00']);
  });

  it('trata los intervalos como semiabiertos: turnos pegados no chocan', () => {
    const busy = [{ start: new Date('2030-05-14T12:00:00Z'), end: new Date('2030-05-14T13:00:00Z') }]; // 09:00–10:00 local
    const starts = generateSlots({ ...base, busy }).map((s) => hhmm(s.startAt));
    expect(starts).toContain('13:00'); // 10:00 local arranca justo cuando termina el ocupado
    expect(starts).not.toContain('12:00');
    expect(starts).not.toContain('12:30');
  });

  it('respeta varias franjas en el mismo día (corte de mediodía)', () => {
    const slots = generateSlots({
      ...base,
      durationMinutes: 30,
      stepMinutes: 30,
      windows: [
        { startMinute: 15 * 60, endMinute: 16 * 60 },
        { startMinute: 9 * 60, endMinute: 10 * 60 },
      ],
    });
    expect(slots.map((s) => hhmm(s.startAt))).toEqual(['12:00', '12:30', '18:00', '18:30']); // ordenadas
  });

  it('aplica anticipación mínima y máxima respecto de "ahora"', () => {
    const now = new Date('2030-05-14T12:10:00Z'); // 09:10 local
    const early = generateSlots({ ...base, now, minLeadMinutes: 60 });
    // mínimo 10:10 local → primer slot posible 10:30
    expect(hhmm(early[0]!.startAt)).toBe('13:30');

    const far = generateSlots({ ...base, now: new Date('2030-05-01T12:00:00Z'), maxAdvanceDays: 7 });
    expect(far).toEqual([]); // el 14 está a 13 días
  });

  it('admite franjas que llegan hasta las 24:00', () => {
    const slots = generateSlots({ ...base, windows: [{ startMinute: 22 * 60, endMinute: 24 * 60 }], stepMinutes: 60 });
    expect(slots.map((s) => hhmm(s.startAt))).toEqual(['01:00', '02:00']); // 22:00 y 23:00 locales (día siguiente en UTC)
  });

  it('mantiene la hora de pared en un día con cambio de horario (DST)', () => {
    // New York adelanta el reloj el 2026-03-08: 09:00 local es 13:00Z (EDT), no 14:00Z (EST).
    const [slot] = generateSlots({
      date: '2026-03-08',
      timezone: 'America/New_York',
      windows: [{ startMinute: 9 * 60, endMinute: 10 * 60 }],
      durationMinutes: 60,
      stepMinutes: 60,
    });
    expect(slot!.startAt.toISOString()).toBe('2026-03-08T13:00:00.000Z');
  });

  it('rechaza una fecha inválida', () => {
    expect(() => generateSlots({ ...base, date: '2030-13-45' })).toThrow();
  });
});
