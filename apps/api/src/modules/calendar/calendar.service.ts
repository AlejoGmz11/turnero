import type { Db } from '../../shared/db.js';
import { unprocessable } from '../../shared/errors.js';
import { localDayBounds, parseTimeToMinutes, startOfLocalDay } from '../../shared/time.js';
import type { Business } from '../business/business.repo.js';
import { listBookings, type BookingView } from '../bookings/bookings.service.js';
import { listBlocks, listResources, getService, type Block } from '../resources/resources.service.js';
import { generateSlots, type Interval, type WorkingWindow } from './slots.js';

export interface AvailabilityResult {
  date: string;
  timezone: string;
  service: { id: string; name: string; durationMinutes: number; priceCents: number };
  resources: { id: string; name: string; slots: { startAt: string; endAt: string }[] }[];
}

/** Cargamos franjas por recurso para un día de la semana concreto. */
async function loadWindows(db: Db, resourceIds: string[], weekday: number): Promise<Map<string, WorkingWindow[]>> {
  const { rows } = await db.query<{ resource_id: string; start_time: string; end_time: string }>(
    'SELECT resource_id, start_time, end_time FROM availability_rules WHERE resource_id = ANY($1::uuid[]) AND weekday = $2',
    [resourceIds, weekday],
  );
  const map = new Map<string, WorkingWindow[]>();
  for (const r of rows) {
    const list = map.get(r.resource_id) ?? [];
    list.push({ startMinute: parseTimeToMinutes(r.start_time), endMinute: parseTimeToMinutes(r.end_time) });
    map.set(r.resource_id, list);
  }
  return map;
}

/** Turnos activos + bloqueos de varios recursos que tocan [from, to). */
async function loadBusy(db: Db, resourceIds: string[], from: Date, to: Date): Promise<Map<string, Interval[]>> {
  const map = new Map<string, Interval[]>(resourceIds.map((id) => [id, []]));
  const { rows } = await db.query<{ resource_id: string; start_at: Date; end_at: Date }>(
    `SELECT resource_id, start_at, end_at FROM bookings
       WHERE resource_id = ANY($1::uuid[]) AND status <> 'CANCELLED' AND start_at < $3 AND end_at > $2
     UNION ALL
     SELECT resource_id, start_at, end_at FROM resource_blocks
       WHERE resource_id = ANY($1::uuid[]) AND start_at < $3 AND end_at > $2`,
    [resourceIds, from, to],
  );
  for (const r of rows) map.get(r.resource_id)!.push({ start: r.start_at, end: r.end_at });
  return map;
}

/**
 * Disponibilidad pública para un servicio en un día local:
 * para cada recurso activo que presta el servicio, sus slots libres respetando
 * franjas de atención, turnos existentes, bloqueos, anticipación mínima y máxima.
 */
export async function getAvailability(
  db: Db,
  business: Business,
  query: { serviceId: string; date: string; resourceId?: string },
  now: Date = new Date(),
): Promise<AvailabilityResult> {
  const service = await getService(db, business.id, query.serviceId); // 404 si no es de este negocio
  if (!service.active) throw unprocessable('SERVICE_INACTIVE', 'El servicio no está disponible');

  let resources = (await listResources(db, business.id, { onlyActive: true })).filter((r) => r.serviceIds.includes(service.id));
  if (query.resourceId) {
    resources = resources.filter((r) => r.id === query.resourceId);
    if (resources.length === 0) throw unprocessable('SERVICE_NOT_OFFERED', 'Ese recurso no presta el servicio elegido');
  }

  const day = startOfLocalDay(query.date, business.timezone);
  const result: AvailabilityResult = {
    date: query.date,
    timezone: business.timezone,
    service: { id: service.id, name: service.name, durationMinutes: service.durationMinutes, priceCents: service.priceCents },
    resources: [],
  };
  if (resources.length === 0) return result;

  const ids = resources.map((r) => r.id);
  const bounds = localDayBounds(query.date, business.timezone);
  const [windows, busy] = await Promise.all([loadWindows(db, ids, day.weekday), loadBusy(db, ids, bounds.start, bounds.end)]);

  for (const r of resources) {
    const slots = generateSlots({
      date: query.date,
      timezone: business.timezone,
      windows: windows.get(r.id) ?? [],
      durationMinutes: service.durationMinutes,
      stepMinutes: business.slotStepMinutes,
      busy: busy.get(r.id) ?? [],
      now,
      minLeadMinutes: business.minLeadMinutes,
      maxAdvanceDays: business.maxAdvanceDays,
    });
    result.resources.push({
      id: r.id,
      name: r.name,
      slots: slots.map((s) => ({ startAt: s.startAt.toISOString(), endAt: s.endAt.toISOString() })),
    });
  }
  return result;
}

/** Tope de turnos por consulta de calendario (hasta 31 días). Si se supera, la respuesta lo marca con `truncated`. */
const CALENDAR_MAX_BOOKINGS = 5000;

export interface CalendarView {
  timezone: string;
  from: string;
  days: number;
  resources: { id: string; name: string; active: boolean; windows: { weekday: number; startMinute: number; endMinute: number }[] }[];
  bookings: BookingView[];
  /** true si había más turnos que el tope y la lista vino recortada. */
  truncated: boolean;
  blocks: Block[];
}

/** Vista de calendario del panel: recursos, franjas, turnos y bloqueos de un rango de días locales. */
export async function getCalendar(db: Db, business: Business, dateISO: string, days: number): Promise<CalendarView> {
  const first = startOfLocalDay(dateISO, business.timezone);
  const from = first.toJSDate();
  const end = first.plus({ days }).toJSDate();

  const resources = await listResources(db, business.id);
  const { rows: rules } = await db.query<{ resource_id: string; weekday: number; start_time: string; end_time: string }>(
    `SELECT ar.resource_id, ar.weekday, ar.start_time, ar.end_time
     FROM availability_rules ar JOIN resources r ON r.id = ar.resource_id WHERE r.business_id = $1 ORDER BY ar.weekday, ar.start_time`,
    [business.id],
  );
  const [bookings, blocks] = await Promise.all([
    listBookings(db, business, { from, to: end, includeCancelled: true, limit: CALENDAR_MAX_BOOKINGS }),
    listBlocks(db, business.id, { from, to: end }),
  ]);

  return {
    timezone: business.timezone,
    from: dateISO,
    days,
    resources: resources.map((r) => ({
      id: r.id,
      name: r.name,
      active: r.active,
      windows: rules
        .filter((x) => x.resource_id === r.id)
        .map((x) => ({ weekday: x.weekday, startMinute: parseTimeToMinutes(x.start_time), endMinute: parseTimeToMinutes(x.end_time) })),
    })),
    bookings: bookings.items,
    truncated: bookings.total > bookings.items.length,
    blocks,
  };
}
