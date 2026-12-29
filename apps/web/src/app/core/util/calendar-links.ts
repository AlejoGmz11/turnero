/**
 * "Agregar al calendario" sin dependencias: un archivo .ics (Apple, Outlook, cualquier app)
 * y el link de Google Calendar. Las fechas viajan en UTC (sufijo Z), así cada calendario
 * las muestra en la zona horaria de quien lo abre.
 */
export interface CalendarEvent {
  /** Identificador estable: si se descarga dos veces, el calendario lo reemplaza en lugar de duplicarlo. */
  uid: string;
  title: string;
  startAt: string;
  endAt: string;
  description?: string;
  location?: string;
  url?: string;
}

/** 2026-12-23T20:15:00.000Z → 20261223T201500Z */
const utcStamp = (iso: string): string => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** RFC 5545: se escapan \ ; , y los saltos de línea. */
const escapeText = (s: string): string => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** RFC 5545: líneas de 75 octetos como máximo; las siguientes empiezan con un espacio. */
function fold(line: string): string {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const parts: string[] = [];
  let current = '';
  let size = 0;
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length;
    if (size + n > (parts.length ? 74 : 75)) {
      parts.push(current);
      current = '';
      size = 0;
    }
    current += ch;
    size += n;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

export function buildIcs(e: CalendarEvent, now: Date = new Date()): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Turnero//Reservas//ES',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${e.uid}@turnero`,
    `DTSTAMP:${utcStamp(now.toISOString())}`,
    `DTSTART:${utcStamp(e.startAt)}`,
    `DTEND:${utcStamp(e.endAt)}`,
    `SUMMARY:${escapeText(e.title)}`,
    ...(e.description ? [`DESCRIPTION:${escapeText(e.description)}`] : []),
    ...(e.location ? [`LOCATION:${escapeText(e.location)}`] : []),
    ...(e.url ? [`URL:${e.url}`] : []),
    // Aviso del propio calendario una hora antes, además de los recordatorios del negocio.
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeText(e.title)}`,
    'TRIGGER:-PT1H',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return lines.map(fold).join('\r\n') + '\r\n';
}

export function googleCalendarUrl(e: CalendarEvent): string {
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: e.title,
    dates: `${utcStamp(e.startAt)}/${utcStamp(e.endAt)}`,
    ...(e.description || e.url ? { details: [e.description, e.url].filter(Boolean).join('\n\n') } : {}),
    ...(e.location ? { location: e.location } : {}),
  });
  return `https://calendar.google.com/calendar/render?${params}`;
}

/** Descarga el .ics en el navegador. */
export function downloadIcs(e: CalendarEvent, filename = 'turno.ics'): void {
  const url = URL.createObjectURL(new Blob([buildIcs(e)], { type: 'text/calendar;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Evento de calendario de un turno, con el link de autogestión en la descripción. */
export function bookingEvent(
  b: { id: string; serviceName: string; resourceName: string; startAt: string; endAt: string; manageToken?: string },
  businessName: string,
  origin: string = location.origin,
): CalendarEvent {
  return {
    uid: b.id,
    title: `${b.serviceName} · ${b.resourceName} — ${businessName}`,
    startAt: b.startAt,
    endAt: b.endAt,
    location: businessName,
    description: 'Para reprogramar o cancelar tu turno usá este link:',
    url: b.manageToken ? `${origin}/manage/${b.manageToken}` : undefined,
  };
}

export const icsFilename = (businessName: string): string =>
  `turno-${businessName.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}.ics`;
