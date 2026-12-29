import { describe, expect, it } from 'vitest';
import { computeMetrics, type MetricsInput } from '../../src/modules/metrics/metrics.service.js';

const TZ = 'America/Argentina/Cordoba'; // UTC-3, sin horario de verano
const at = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00-03:00`);

// Lunes 2026-03-02 y martes 2026-03-03. Un recurso abierto 09:00–13:00 (240 min) ambos días.
const base: MetricsInput = {
  timezone: TZ,
  days: ['2026-03-02', '2026-03-03'],
  resources: [{ id: 'r1', name: 'Cancha 1' }],
  rules: [1, 2].map((weekday) => ({ resourceId: 'r1', weekday, startMinute: 540, endMinute: 780 })),
  blocks: [],
  bookings: [],
};

const booking = (date: string, from: string, to: string, extra: Partial<MetricsInput['bookings'][number]> = {}) => ({
  resourceId: 'r1',
  startAt: at(date, from),
  endAt: at(date, to),
  status: 'CONFIRMED' as const,
  source: 'CUSTOMER' as const,
  priceCents: 1000,
  ...extra,
});

describe('computeMetrics', () => {
  it('ocupación, ingresos, cancelaciones y reparto online/dueño', () => {
    const m = computeMetrics({
      ...base,
      bookings: [
        booking('2026-03-02', '09:00', '10:00'),
        booking('2026-03-02', '10:00', '11:00', { source: 'OWNER' }),
        booking('2026-03-03', '09:00', '10:00', { status: 'PENDING', priceCents: 500 }),
        booking('2026-03-03', '11:00', '12:00', { status: 'CANCELLED' }),
      ],
    });
    expect(m.totals).toMatchObject({ bookings: 3, confirmed: 2, pending: 1, cancelled: 1, revenueCents: 2000, pendingRevenueCents: 500 });
    expect(m.totals.cancelRate).toBeCloseTo(1 / 4);
    expect(m.totals.onlineShare).toBeCloseTo(2 / 3);
    // 180 min reservados (el cancelado no ocupa) sobre 480 abiertos
    expect(m.totals.occupancy).toBeCloseTo(180 / 480);
    expect(m.daily.map((d) => d.bookings)).toEqual([2, 1]);
    expect(m.daily[0]!.occupancy).toBeCloseTo(120 / 240);
    expect(m.byResource[0]).toMatchObject({ bookings: 3, bookedMinutes: 180, openMinutes: 480 });
  });

  it('heatmap por día de semana y hora local, y la franja más pedida', () => {
    const m = computeMetrics({
      ...base,
      bookings: [booking('2026-03-02', '09:00', '10:00'), booking('2026-03-03', '09:00', '10:00'), booking('2026-03-03', '10:00', '11:00')],
    });
    expect(m.heatmap).toEqual([
      { weekday: 1, hour: 9, count: 1 },
      { weekday: 2, hour: 9, count: 1 },
      { weekday: 2, hour: 10, count: 1 },
    ]);
    expect(m.busiest).toMatchObject({ count: 1 });
  });

  it('los bloqueos restan horas abiertas y lo reservado fuera de horario no infla la ocupación', () => {
    const m = computeMetrics({
      ...base,
      days: ['2026-03-02'],
      blocks: [{ resourceId: 'r1', startAt: at('2026-03-02', '11:00'), endAt: at('2026-03-02', '13:00') }],
      bookings: [booking('2026-03-02', '08:00', '10:00')], // una hora cae antes de abrir
    });
    expect(m.byResource[0]).toMatchObject({ openMinutes: 120, bookedMinutes: 60 });
    expect(m.totals.occupancy).toBeCloseTo(0.5);
  });

  it('sin datos devuelve ceros, no NaN', () => {
    const m = computeMetrics({ ...base, rules: [] });
    expect(m.totals.occupancy).toBe(0);
    expect(m.totals.cancelRate).toBe(0);
    expect(m.busiest).toBeNull();
  });
});
