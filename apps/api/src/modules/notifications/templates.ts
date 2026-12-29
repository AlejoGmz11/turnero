import { DateTime } from 'luxon';
import type { Channel, OutgoingMessage, ReminderKind } from './provider.js';

export interface ReminderContext {
  kind: ReminderKind;
  channel: Channel;
  to: string;
  customerName: string;
  businessName: string;
  resourceName: string;
  serviceName: string;
  startAt: Date;
  timezone: string;
  manageUrl: string;
}

/** "viernes 16 de enero, 18:30" en la zona del negocio. */
export function formatLocalWhen(startAt: Date, timezone: string): string {
  return DateTime.fromJSDate(startAt, { zone: timezone }).setLocale('es-AR').toFormat("cccc d 'de' LLLL, HH:mm");
}

export function buildReminder(ctx: ReminderContext): OutgoingMessage {
  const when = formatLocalWhen(ctx.startAt, ctx.timezone);
  const lead = ctx.kind === 'REMINDER_24H' ? 'mañana' : 'en unas horas';
  const text =
    `Hola ${ctx.customerName}, te recordamos tu turno de ${ctx.serviceName} (${ctx.resourceName}) en ${ctx.businessName}: ` +
    `${when}. ` +
    `Si no podés venir, cancelalo o reprogramalo acá: ${ctx.manageUrl}`;
  return {
    to: ctx.to,
    subject: `Recordatorio: tu turno es ${lead} — ${ctx.businessName}`,
    text: ctx.channel === 'EMAIL' ? `${text}\n\n¡Te esperamos!` : text,
    vars: { customerName: ctx.customerName, businessName: ctx.businessName, whenLocal: when },
  };
}

export interface WaitlistOpeningContext {
  channel: Channel;
  to: string;
  customerName: string;
  businessName: string;
  serviceName: string;
  startAt: Date;
  timezone: string;
  bookUrl: string;
}

/** "Se liberó un horario": el link lleva a la reserva con el día ya elegido. */
export function buildWaitlistOpening(ctx: WaitlistOpeningContext): OutgoingMessage {
  const when = formatLocalWhen(ctx.startAt, ctx.timezone);
  const text =
    `Hola ${ctx.customerName}, se liberó un horario de ${ctx.serviceName} en ${ctx.businessName}: ${when}. ` +
    `Si lo querés, reservalo acá antes que otro: ${ctx.bookUrl}`;
  return {
    to: ctx.to,
    subject: `Se liberó un horario — ${ctx.businessName}`,
    text: ctx.channel === 'EMAIL' ? `${text}\n\nTe avisamos porque te anotaste en la lista de espera de ese día.` : text,
    vars: { customerName: ctx.customerName, businessName: ctx.businessName, whenLocal: when },
  };
}
