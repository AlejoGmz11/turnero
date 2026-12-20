import type { NotificationProvider, OutgoingMessage, SendResult } from '../provider.js';

export interface WhatsAppCloudConfig {
  token: string;
  phoneNumberId: string;
  /** Plantilla aprobada por Meta. Obligatoria para mensajes iniciados por el negocio fuera de la ventana de 24 h. */
  templateName?: string;
  templateLang: string;
}

/**
 * WhatsApp Business Cloud API (Meta). Si hay plantilla configurada se envía como `template`
 * con 3 parámetros de cuerpo: {{1}} nombre, {{2}} negocio, {{3}} fecha y hora local.
 * Sin plantilla se envía texto libre (solo funciona dentro de la ventana de 24 h o en el sandbox de Meta).
 */
export class WhatsAppCloudProvider implements NotificationProvider {
  readonly channel = 'WHATSAPP' as const;
  readonly name = 'whatsapp-cloud';

  constructor(private readonly config: WhatsAppCloudConfig) {}

  async send(message: OutgoingMessage): Promise<SendResult> {
    const { token, phoneNumberId, templateName, templateLang } = this.config;
    const to = message.to.replace(/^\+/, '');
    const body = templateName
      ? {
          messaging_product: 'whatsapp',
          to,
          type: 'template',
          template: {
            name: templateName,
            language: { code: templateLang },
            components: [
              {
                type: 'body',
                parameters: [message.vars.customerName, message.vars.businessName, message.vars.whenLocal].map((text) => ({ type: 'text', text })),
              },
            ],
          },
        }
      : { messaging_product: 'whatsapp', to, type: 'text', text: { body: message.text } };

    const res = await fetch(`https://graph.facebook.com/v20.0/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    const json = (await res.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: { message?: string } };
    if (!res.ok || !json.messages?.[0]) {
      throw new Error(`WhatsApp Cloud API ${res.status}: ${json.error?.message ?? 'respuesta inesperada'}`);
    }
    return { providerMessageId: json.messages[0].id };
  }
}
