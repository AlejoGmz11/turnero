export type Channel = 'EMAIL' | 'WHATSAPP';
export type ReminderKind = 'REMINDER_24H' | 'REMINDER_2H';
/** Todo lo que viaja por la cola: recordatorios y avisos de lista de espera. */
export type NotificationKind = ReminderKind | 'WAITLIST_OPENING';

/** Lo que un proveedor necesita para entregar un mensaje, ya con el texto armado. */
export interface OutgoingMessage {
  /** Email o teléfono en formato internacional, según el canal. */
  to: string;
  subject: string;
  text: string;
  /** Variables crudas por si el proveedor las necesita (p. ej. plantillas de WhatsApp). */
  vars: { customerName: string; businessName: string; whenLocal: string };
}

export interface SendResult {
  providerMessageId: string;
}

/**
 * Contrato de un canal de salida. El worker solo conoce esta interfaz: sumar SMS o Telegram
 * es escribir otra clase y registrarla en `registry.ts`, sin tocar la lógica de reintentos.
 * `send` debe lanzar una excepción ante cualquier fallo (el worker decide el reintento).
 */
export interface NotificationProvider {
  readonly channel: Channel;
  readonly name: string;
  send(message: OutgoingMessage): Promise<SendResult>;
}

export type ProviderRegistry = Record<Channel, NotificationProvider>;
