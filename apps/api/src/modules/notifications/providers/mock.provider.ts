import { randomUUID } from 'node:crypto';
import { logger } from '../../../shared/logger.js';
import type { Channel, NotificationProvider, OutgoingMessage, SendResult } from '../provider.js';

/** "matias@example.com" → "ma***@example.com"; "+5493515550102" → "+549351***102". */
export function maskContact(to: string): string {
  const at = to.indexOf('@');
  if (at > 0) return `${to.slice(0, Math.min(2, at))}***${to.slice(at)}`;
  return to.length > 7 ? `${to.slice(0, 7)}***${to.slice(-3)}` : '***';
}

/**
 * Proveedor "sandbox": no sale a ninguna red. Registra el mensaje en el log y lo guarda en
 * `outbox` para inspeccionarlo. Permite desarrollar y testear todo el flujo sin credenciales.
 * `failWith` simula un proveedor caído (útil para probar reintentos).
 */
export class MockProvider implements NotificationProvider {
  readonly name = 'mock';
  readonly outbox: OutgoingMessage[] = [];
  /** Si devuelve un Error, `send` falla con él. */
  failWith?: (message: OutgoingMessage, attempt: number) => Error | undefined;
  private attempts = 0;

  constructor(readonly channel: Channel) {}

  async send(message: OutgoingMessage): Promise<SendResult> {
    this.attempts += 1;
    const failure = this.failWith?.(message, this.attempts);
    if (failure) throw failure;
    this.outbox.push(message);
    // Sin el texto: lleva el link /manage/{token}, que da control del turno a quien lo lea en los logs.
    logger.info(`[mock:${this.channel}] → ${maskContact(message.to)}`, { subject: message.subject });
    return { providerMessageId: `mock-${randomUUID()}` };
  }
}
