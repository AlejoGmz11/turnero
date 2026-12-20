import { DateTime } from 'luxon';

/**
 * Convenciones de tiempo:
 *  - Persistencia y API: instantes en UTC (ISO-8601 con `Z`).
 *  - Horarios de atención ("de 9 a 13"): hora LOCAL del negocio, como minutos desde la medianoche.
 *  - La conversión local ⇄ UTC es siempre explícita y pasa por una zona IANA.
 */

/** "HH:MM" o "HH:MM:SS" → minutos desde medianoche. "24:00" → 1440. */
export function parseTimeToMinutes(value: string): number {
  const m = /^(\d{2}):(\d{2})(?::\d{2})?$/.exec(value);
  if (!m) throw new Error(`Hora inválida: ${value}`);
  const minutes = Number(m[1]) * 60 + Number(m[2]);
  if (minutes > 1440 || Number(m[2]) > 59) throw new Error(`Hora inválida: ${value}`);
  return minutes;
}

export function formatMinutes(minutes: number): string {
  const h = String(Math.floor(minutes / 60)).padStart(2, '0');
  const m = String(minutes % 60).padStart(2, '0');
  return `${h}:${m}`;
}

export function isValidTimeZone(tz: string): boolean {
  return DateTime.local().setZone(tz).isValid;
}

/** Medianoche local del día `dateISO` (YYYY-MM-DD) en la zona dada. */
export function startOfLocalDay(dateISO: string, timezone: string): DateTime {
  const day = DateTime.fromISO(dateISO, { zone: timezone }).startOf('day');
  if (!day.isValid) throw new Error(`Fecha inválida: ${dateISO}`);
  return day;
}

/**
 * Instante correspondiente a "minuto M del día local". Se arma con el reloj de pared
 * (no sumando minutos a la medianoche) para que en días con cambio de horario
 * "09:00" siga siendo las 09:00 locales.
 */
export function atLocalMinute(day: DateTime, minute: number): DateTime {
  const dayOffset = Math.floor(minute / 1440);
  const rest = minute % 1440;
  return day.plus({ days: dayOffset }).set({ hour: Math.floor(rest / 60), minute: rest % 60, second: 0, millisecond: 0 });
}

/** Rango UTC [inicio, fin) que cubre el día local `dateISO`. */
export function localDayBounds(dateISO: string, timezone: string): { start: Date; end: Date } {
  const day = startOfLocalDay(dateISO, timezone);
  return { start: day.toJSDate(), end: day.plus({ days: 1 }).toJSDate() };
}

export function localDateOf(instant: Date, timezone: string): string {
  return DateTime.fromJSDate(instant, { zone: timezone }).toISODate()!;
}

export function localWeekdayOf(instant: Date, timezone: string): number {
  return DateTime.fromJSDate(instant, { zone: timezone }).weekday; // 1 = lunes … 7 = domingo
}

export const addMinutes = (d: Date, minutes: number): Date => new Date(d.getTime() + minutes * 60_000);
export const addHours = (d: Date, hours: number): Date => addMinutes(d, hours * 60);
export const addDays = (d: Date, days: number): Date => addMinutes(d, days * 1440);
