import { describe, expect, it } from 'vitest';
import { bookingEvent, buildIcs, googleCalendarUrl, icsFilename, type CalendarEvent } from './calendar-links';

const event: CalendarEvent = {
  uid: 'b-123',
  title: 'Corte con Juan, Barbería Don Corte',
  startAt: '2026-12-23T20:15:00.000Z',
  endAt: '2026-12-23T20:45:00.000Z',
  description: 'Reprogramá o cancelá desde tu link; hasta 2 h antes.',
  location: 'Barbería Don Corte',
  url: 'https://turnero.test/manage/abc',
};

describe('calendar-links', () => {
  it('arma un .ics válido con fechas UTC, texto escapado y CRLF', () => {
    const ics = buildIcs(event, new Date('2026-12-20T10:00:00Z'));
    expect(ics).toContain('DTSTART:20261223T201500Z\r\n');
    expect(ics).toContain('DTEND:20261223T204500Z\r\n');
    expect(ics).toContain('SUMMARY:Corte con Juan\\, Barbería Don Corte');
    expect(ics).toContain('DESCRIPTION:Reprogramá o cancelá desde tu link\\; hasta 2 h antes.');
    expect(ics).toContain('UID:b-123@turnero');
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    // ninguna línea pasa de 75 octetos (RFC 5545)
    for (const line of ics.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  });

  it('nombre de archivo sin acentos ni espacios y evento con el link de gestión', () => {
    expect(icsFilename('Barbería Don Corte')).toBe('turno-barberia-don-corte.ics');
    const e = bookingEvent(
      { id: 'b1', serviceName: 'Corte', resourceName: 'Juan', startAt: event.startAt, endAt: event.endAt, manageToken: 'tok' },
      'Barbería Don Corte',
      'https://turnero.test',
    );
    expect(e.url).toBe('https://turnero.test/manage/tok');
    expect(e.title).toBe('Corte · Juan — Barbería Don Corte');
  });

  it('arma el link de Google Calendar con el rango en UTC', () => {
    const url = new URL(googleCalendarUrl(event));
    expect(url.hostname).toBe('calendar.google.com');
    expect(url.searchParams.get('dates')).toBe('20261223T201500Z/20261223T204500Z');
    expect(url.searchParams.get('text')).toBe(event.title);
    expect(url.searchParams.get('details')).toContain(event.url);
  });
});
