import { env } from '../../config/env.js';
import { logger } from '../../shared/logger.js';
import type { ProviderRegistry } from './provider.js';
import { MockProvider } from './providers/mock.provider.js';
import { SmtpEmailProvider } from './providers/smtp-email.provider.js';
import { WhatsAppCloudProvider } from './providers/whatsapp-cloud.provider.js';

/** Arma los proveedores según EMAIL_PROVIDER / WHATSAPP_PROVIDER. Por defecto, mock (sandbox). */
export function buildProviders(): ProviderRegistry {
  const email =
    env.EMAIL_PROVIDER === 'smtp'
      ? new SmtpEmailProvider({ host: env.SMTP_HOST, port: env.SMTP_PORT, user: env.SMTP_USER || undefined, pass: env.SMTP_PASS || undefined, from: env.SMTP_FROM })
      : new MockProvider('EMAIL');

  let whatsapp;
  if (env.WHATSAPP_PROVIDER === 'cloud') {
    if (!env.WHATSAPP_TOKEN || !env.WHATSAPP_PHONE_NUMBER_ID) {
      throw new Error('WHATSAPP_PROVIDER=cloud requiere WHATSAPP_TOKEN y WHATSAPP_PHONE_NUMBER_ID');
    }
    whatsapp = new WhatsAppCloudProvider({
      token: env.WHATSAPP_TOKEN,
      phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID,
      templateName: env.WHATSAPP_TEMPLATE_NAME || undefined,
      templateLang: env.WHATSAPP_TEMPLATE_LANG,
    });
  } else {
    whatsapp = new MockProvider('WHATSAPP');
  }
  if (env.NODE_ENV === 'production' && (env.EMAIL_PROVIDER === 'mock' || env.WHATSAPP_PROVIDER === 'mock')) {
    logger.warn('Hay canales de notificación en modo mock: los recordatorios NO se envían de verdad', {
      email: env.EMAIL_PROVIDER,
      whatsapp: env.WHATSAPP_PROVIDER,
    });
  }
  return { EMAIL: email, WHATSAPP: whatsapp };
}

let shared: ProviderRegistry | undefined;
export const getProviders = (): ProviderRegistry => (shared ??= buildProviders());
/** Solo para tests: reemplaza los proveedores por instancias controladas. */
export const setProvidersForTesting = (p: ProviderRegistry | undefined): void => {
  shared = p;
};
