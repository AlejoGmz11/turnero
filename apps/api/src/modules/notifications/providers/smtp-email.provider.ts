import nodemailer, { type Transporter } from 'nodemailer';
import type { NotificationProvider, OutgoingMessage, SendResult } from '../provider.js';

export interface SmtpConfig {
  host: string;
  port: number;
  user?: string;
  pass?: string;
  from: string;
}

/** Email real por SMTP (Mailpit en desarrollo, SES/SendGrid/Gmail en producción). */
export class SmtpEmailProvider implements NotificationProvider {
  readonly channel = 'EMAIL' as const;
  readonly name = 'smtp';
  private readonly transporter: Transporter;

  constructor(private readonly config: SmtpConfig) {
    this.transporter = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.port === 465,
      auth: config.user ? { user: config.user, pass: config.pass } : undefined,
      connectionTimeout: 10_000,
      socketTimeout: 15_000,
    });
  }

  async send(message: OutgoingMessage): Promise<SendResult> {
    const info = await this.transporter.sendMail({
      from: this.config.from,
      to: message.to,
      subject: message.subject,
      text: message.text,
    });
    return { providerMessageId: String(info.messageId) };
  }
}
