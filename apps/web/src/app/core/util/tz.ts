/**
 * Utilidades de fecha/hora con zona horaria EXPLÍCITA.
 * La API entrega instantes UTC; acá se convierten a la hora local del negocio (no a la del navegador)
 * con Intl, sin dependencias. Las "fechas locales" son strings YYYY-MM-DD.
 */

const LOCALE = 'es-AR';

interface Parts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function partsOf(instant: Date, timeZone: string): Parts {
  const out: Record<string, number> = {};
  for (const p of new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(instant)) {
    if (p.type !== 'literal') out[p.type] = Number(p.value);
  }
  return out as unknown as Parts;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** "10:30" en la zona indicada. */
export function formatTime(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat(LOCALE, { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
}

/** Fecha local (YYYY-MM-DD) de un instante en la zona indicada. */
export function localDateOf(iso: string | Date, timeZone: string): string {
  const p = partsOf(typeof iso === 'string' ? new Date(iso) : iso, timeZone);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/** Hoy, como fecha local del negocio. */
export const todayIn = (timeZone: string): string => localDateOf(new Date(), timeZone);

/** Minutos desde la medianoche local de un instante. */
export function minutesOfDay(iso: string, timeZone: string): number {
  const p = partsOf(new Date(iso), timeZone);
  return p.hour * 60 + p.minute;
}

export function addDaysISO(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** 1 = lunes … 7 = domingo (igual que el backend). */
export function isoWeekday(date: string): number {
  const dow = new Date(`${date}T12:00:00Z`).getUTCDay();
  return dow === 0 ? 7 : dow;
}

function offsetMinutes(instant: Date, timeZone: string): number {
  const p = partsOf(instant, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - (instant.getTime() - instant.getMilliseconds())) / 60_000);
}

/** Convierte "fecha + HH:MM de pared en la zona" al instante UTC correspondiente. */
export function localToInstant(date: string, hhmm: string, timeZone: string): Date {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const [h, min] = hhmm.split(':').map(Number) as [number, number];
  const wall = Date.UTC(y, m - 1, d, h, min);
  const first = wall - offsetMinutes(new Date(wall), timeZone) * 60_000;
  // Segunda pasada: si el primer intento cruzó un cambio de horario, el desfase correcto es el del resultado.
  return new Date(wall - offsetMinutes(new Date(first), timeZone) * 60_000);
}

export const weekdayShort = (date: string): string =>
  new Intl.DateTimeFormat(LOCALE, { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`)).replace('.', '');

export const dayOfMonth = (date: string): number => Number(date.slice(8, 10));

export const monthShort = (date: string): string =>
  new Intl.DateTimeFormat(LOCALE, { month: 'short', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`)).replace('.', '');

/** "viernes 17 de mayo". */
export function formatDateLong(date: string): string {
  // Se arma por partes: la puntuación de Intl ("viernes, 17 de mayo") varía según la versión de ICU.
  const parts = new Intl.DateTimeFormat(LOCALE, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).formatToParts(new Date(`${date}T12:00:00Z`));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('weekday')} ${get('day')} de ${get('month')}`;
}

/** "viernes 17 de mayo, 18:30" en la zona del negocio. */
export const formatInstantLong = (iso: string, timeZone: string): string =>
  `${formatDateLong(localDateOf(iso, timeZone))}, ${formatTime(iso, timeZone)}`;

export const formatMinutes = (minutes: number): string => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;

const money = new Intl.NumberFormat(LOCALE, { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 });
export const formatMoney = (cents: number): string => money.format(cents / 100);
