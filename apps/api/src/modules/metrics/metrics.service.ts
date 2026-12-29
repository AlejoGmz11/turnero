import { DateTime } from 'luxon';
import type { Db } from '../../shared/db.js';
import { atLocalMinute, parseTimeToMinutes, startOfLocalDay } from '../../shared/time.js';
import type { Business } from '../business/business.repo.js';

/**
 * Métricas del panel sobre un rango de días LOCALES del negocio.
 * La consulta trae filas crudas y `computeMetrics` (pura, testeable sin base) arma los números.
 */

export interface MetricsInput {
  timezone: string;
  /** Días locales YYYY-MM-DD del rango, en orden. */
  days: string[];
  resources: { id: string; name: string }[];
  rules: { resourceId: string; weekday: number; startMinute: number; endMinute: number }[];
  blocks: { resourceId: string; startAt: Date; endAt: Date }[];
  bookings: {
    resourceId: string;
    startAt: Date;
    endAt: Date;
    status: 'PENDING' | 'CONFIRMED' | 'CANCELLED';
    source: 'CUSTOMER' | 'OWNER';
    priceCents: number;
  }[];
}

export interface Metrics {
  from: string;
  to: string;
  totals: {
    bookings: number;
    confirmed: number;
    pending: number;
    cancelled: number;
    /** cancelados / (activos + cancelados), 0..1 */
    cancelRate: number;
    /** Ingresos de turnos confirmados, en centavos (precio actual del servicio). */
    revenueCents: number;
    /** Lo que sumarían los pendientes si se confirman. */
    pendingRevenueCents: number;
    /** Minutos reservados / minutos abiertos (sin bloqueos), 0..1 */
    occupancy: number;
    /** Porcentaje de turnos que entraron por la reserva online (no cargados por el dueño), 0..1 */
    onlineShare: number;
  };
  daily: { date: string; bookings: number; cancelled: number; revenueCents: number; occupancy: number }[];
  byResource: { id: string; name: string; bookings: number; bookedMinutes: number; openMinutes: number; occupancy: number }[];
  /** heatmap[weekday 1..7][hora 0..23] = turnos activos que empiezan en esa hora local. */
  heatmap: { weekday: number; hour: number; count: number }[];
  busiest: { weekday: number; hour: number; count: number } | null;
}

interface Interval {
  start: number;
  end: number;
}

const overlap = (a: Interval, b: Interval): number => Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));

/** Suma la parte de `xs` que cae dentro de `windows` (las ventanas de un mismo día no se solapan entre sí). */
const coveredMs = (xs: Interval[], windows: Interval[]): number => xs.reduce((acc, x) => acc + windows.reduce((s, w) => s + overlap(x, w), 0), 0);

export function computeMetrics(input: MetricsInput): Metrics {
  const { timezone: tz, days } = input;
  const ratio = (a: number, b: number) => (b > 0 ? a / b : 0);

  const perResource = new Map(input.resources.map((r) => [r.id, { id: r.id, name: r.name, bookings: 0, bookedMs: 0, openMs: 0 }]));
  const daily = days.map((date) => ({ date, bookings: 0, cancelled: 0, revenueCents: 0, bookedMs: 0, openMs: 0 }));
  const dayIndex = new Map(days.map((d, i) => [d, i]));
  const heat = new Map<string, number>();

  // Ventanas abiertas por recurso y día, ya en instantes, menos los bloqueos.
  const windowsOf = new Map<string, Interval[]>(); // `${resourceId}|${date}`
  for (const date of days) {
    const day = startOfLocalDay(date, tz);
    for (const r of input.resources) {
      const raw = input.rules
        .filter((x) => x.resourceId === r.id && x.weekday === day.weekday)
        .map((x) => ({ start: atLocalMinute(day, x.startMinute).toMillis(), end: atLocalMinute(day, x.endMinute).toMillis() }));
      const blocks = input.blocks.filter((b) => b.resourceId === r.id).map((b) => ({ start: b.startAt.getTime(), end: b.endAt.getTime() }));
      // Restar bloqueos: se parte cada ventana en los tramos que quedan libres.
      let open = raw;
      for (const b of blocks) {
        open = open.flatMap((w) => {
          if (overlap(w, b) === 0) return [w];
          return [
            ...(b.start > w.start ? [{ start: w.start, end: b.start }] : []),
            ...(b.end < w.end ? [{ start: b.end, end: w.end }] : []),
          ];
        });
      }
      windowsOf.set(`${r.id}|${date}`, open);
      const ms = open.reduce((s, w) => s + (w.end - w.start), 0);
      perResource.get(r.id)!.openMs += ms;
      daily[dayIndex.get(date)!]!.openMs += ms;
    }
  }

  let confirmed = 0, pending = 0, cancelled = 0, revenue = 0, pendingRevenue = 0, online = 0;
  for (const b of input.bookings) {
    const local = DateTime.fromJSDate(b.startAt, { zone: tz });
    const date = local.toISODate()!;
    const di = dayIndex.get(date);
    if (di === undefined) continue; // fuera del rango (el SQL ya filtra; defensa)
    const d = daily[di]!;
    if (b.status === 'CANCELLED') {
      cancelled++;
      d.cancelled++;
      continue;
    }
    if (b.status === 'CONFIRMED') {
      confirmed++;
      revenue += b.priceCents;
      d.revenueCents += b.priceCents;
    } else {
      pending++;
      pendingRevenue += b.priceCents;
    }
    if (b.source === 'CUSTOMER') online++;
    d.bookings++;
    const key = `${local.weekday}|${local.hour}`;
    heat.set(key, (heat.get(key) ?? 0) + 1);

    const r = perResource.get(b.resourceId);
    if (r) {
      r.bookings++;
      // Solo cuenta el tiempo dentro del horario abierto, así la ocupación nunca pasa de 100 %.
      const ms = coveredMs([{ start: b.startAt.getTime(), end: b.endAt.getTime() }], windowsOf.get(`${b.resourceId}|${date}`) ?? []);
      r.bookedMs += ms;
      d.bookedMs += ms;
    }
  }

  const active = confirmed + pending;
  const totalOpen = [...perResource.values()].reduce((s, r) => s + r.openMs, 0);
  const totalBooked = [...perResource.values()].reduce((s, r) => s + r.bookedMs, 0);
  const heatmap = [...heat.entries()]
    .map(([k, count]) => {
      const [weekday, hour] = k.split('|').map(Number) as [number, number];
      return { weekday, hour, count };
    })
    .sort((a, b) => a.weekday - b.weekday || a.hour - b.hour);
  const busiest = heatmap.reduce<Metrics['busiest']>((best, c) => (!best || c.count > best.count ? c : best), null);

  return {
    from: days[0]!,
    to: days[days.length - 1]!,
    totals: {
      bookings: active,
      confirmed,
      pending,
      cancelled,
      cancelRate: ratio(cancelled, active + cancelled),
      revenueCents: revenue,
      pendingRevenueCents: pendingRevenue,
      occupancy: ratio(totalBooked, totalOpen),
      onlineShare: ratio(online, active),
    },
    daily: daily.map(({ bookedMs, openMs, ...d }) => ({ ...d, occupancy: ratio(bookedMs, openMs) })),
    byResource: [...perResource.values()].map((r) => ({
      id: r.id,
      name: r.name,
      bookings: r.bookings,
      bookedMinutes: Math.round(r.bookedMs / 60_000),
      openMinutes: Math.round(r.openMs / 60_000),
      occupancy: ratio(r.bookedMs, r.openMs),
    })),
    heatmap,
    busiest,
  };
}

export async function getMetrics(db: Db, business: Business, from: string, dayCount: number): Promise<Metrics> {
  const first = startOfLocalDay(from, business.timezone);
  const days = Array.from({ length: dayCount }, (_, i) => first.plus({ days: i }).toISODate()!);
  const start = first.toJSDate();
  const end = first.plus({ days: dayCount }).toJSDate();

  const [resources, rules, blocks, bookings] = await Promise.all([
    db.query<{ id: string; name: string }>('SELECT id, name FROM resources WHERE business_id = $1 AND active ORDER BY position, name', [business.id]),
    db.query<{ resource_id: string; weekday: number; start_time: string; end_time: string }>(
      `SELECT ar.resource_id, ar.weekday, ar.start_time, ar.end_time FROM availability_rules ar
       JOIN resources r ON r.id = ar.resource_id WHERE r.business_id = $1 AND r.active`,
      [business.id],
    ),
    db.query<{ resource_id: string; start_at: Date; end_at: Date }>(
      `SELECT b.resource_id, b.start_at, b.end_at FROM resource_blocks b JOIN resources r ON r.id = b.resource_id
       WHERE r.business_id = $1 AND b.start_at < $3 AND b.end_at > $2`,
      [business.id, start, end],
    ),
    db.query<{ resource_id: string; start_at: Date; end_at: Date; status: 'PENDING' | 'CONFIRMED' | 'CANCELLED'; source: 'CUSTOMER' | 'OWNER'; price_cents: number }>(
      `SELECT b.resource_id, b.start_at, b.end_at, b.status, b.source, s.price_cents
       FROM bookings b JOIN services s ON s.id = b.service_id
       WHERE b.business_id = $1 AND b.start_at >= $2 AND b.start_at < $3`,
      [business.id, start, end],
    ),
  ]);

  return computeMetrics({
    timezone: business.timezone,
    days,
    resources: resources.rows,
    rules: rules.rows.map((r) => ({ resourceId: r.resource_id, weekday: r.weekday, startMinute: parseTimeToMinutes(r.start_time), endMinute: parseTimeToMinutes(r.end_time) })),
    blocks: blocks.rows.map((b) => ({ resourceId: b.resource_id, startAt: b.start_at, endAt: b.end_at })),
    bookings: bookings.rows.map((b) => ({ resourceId: b.resource_id, startAt: b.start_at, endAt: b.end_at, status: b.status, source: b.source, priceCents: b.price_cents })),
  });
}
