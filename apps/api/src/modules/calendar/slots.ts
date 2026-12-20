import { DateTime } from 'luxon';
import { addDays, addMinutes, atLocalMinute, startOfLocalDay } from '../../shared/time.js';

/** Franja de atención en hora local, en minutos desde medianoche (fin exclusivo, puede ser 1440). */
export interface WorkingWindow {
  startMinute: number;
  endMinute: number;
}

export interface Interval {
  start: Date;
  end: Date;
}

export interface Slot {
  startAt: Date;
  endAt: Date;
}

export interface SlotParams {
  /** Día local a calcular, YYYY-MM-DD. */
  date: string;
  /** Zona IANA del negocio. */
  timezone: string;
  /** Franjas de atención de ESE día de la semana para el recurso. */
  windows: WorkingWindow[];
  durationMinutes: number;
  /** Paso de la grilla (cada cuántos minutos arranca un turno), anclado al inicio de cada franja. */
  stepMinutes: number;
  /** Turnos activos y bloqueos que ocupan el recurso. */
  busy?: Interval[];
  /** Si se informa, se descartan slots que arrancan antes de `now + minLeadMinutes`. */
  now?: Date;
  minLeadMinutes?: number;
  /** Si se informa junto con `now`, se descartan slots más allá de `now + maxAdvanceDays`. */
  maxAdvanceDays?: number;
}

/**
 * Calcula los slots reservables de un recurso en un día local.
 * Función PURA (sin base de datos ni reloj implícito): fácil de testear y reutilizable
 * tanto para mostrar disponibilidad como para validar que un horario pedido pertenece a la grilla.
 *
 * Los intervalos son semiabiertos [inicio, fin): un turno que termina a las 10:00
 * NO bloquea otro que empieza a las 10:00.
 */
export function generateSlots(params: SlotParams): Slot[] {
  const { timezone, windows, durationMinutes, stepMinutes, busy = [] } = params;
  if (durationMinutes <= 0 || stepMinutes <= 0) return [];

  const day: DateTime = startOfLocalDay(params.date, timezone);
  const earliest = params.now ? addMinutes(params.now, params.minLeadMinutes ?? 0) : undefined;
  const latest = params.now && params.maxAdvanceDays !== undefined ? addDays(params.now, params.maxAdvanceDays) : undefined;

  const slots: Slot[] = [];
  const ordered = [...windows].sort((a, b) => a.startMinute - b.startMinute);

  for (const w of ordered) {
    const windowEnd = atLocalMinute(day, w.endMinute).toJSDate();
    for (let minute = w.startMinute; minute < w.endMinute; minute += stepMinutes) {
      const startAt = atLocalMinute(day, minute).toJSDate();
      const endAt = addMinutes(startAt, durationMinutes);
      if (endAt > windowEnd) break; // el turno no entra completo en la franja

      if (earliest && startAt < earliest) continue;
      if (latest && startAt > latest) continue;
      if (busy.some((b) => startAt < b.end && endAt > b.start)) continue;

      slots.push({ startAt, endAt });
    }
  }
  return slots;
}
