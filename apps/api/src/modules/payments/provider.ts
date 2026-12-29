import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { env } from '../../config/env.js';

export interface CheckoutInput {
  bookingId: string;
  title: string;
  amountCents: number;
  payerEmail?: string | null;
  /** Adonde vuelve el cliente después de pagar (o de abandonar). */
  returnUrl: string;
  /** Hasta cuándo se puede pagar: después de eso la reserva se libera. */
  expiresAt: Date;
}

export interface PaymentInfo {
  id: string;
  status: 'approved' | 'pending' | 'in_process' | 'rejected' | 'cancelled' | 'refunded' | 'charged_back' | string;
  /** Lo que mandamos como `external_reference`: el id de la reserva. */
  bookingId: string | null;
  amountCents: number;
}

/**
 * Contrato del cobro de señas. Igual que con las notificaciones: el resto del sistema solo conoce
 * esta interfaz, y en desarrollo/tests se usa el simulado (sin credenciales ni red).
 */
export interface PaymentProvider {
  readonly name: 'mock' | 'mercadopago';
  createCheckout(input: CheckoutInput): Promise<{ ref: string; checkoutUrl: string }>;
  getPayment(paymentId: string): Promise<PaymentInfo>;
  /** ¿La notificación viene de verdad del proveedor? */
  verifyWebhook(headers: Record<string, string | undefined>, dataId: string | undefined): boolean;
}

/** Checkout Pro de Mercado Pago: preferencia + webhook firmado + consulta del pago. */
export class MercadoPagoProvider implements PaymentProvider {
  readonly name = 'mercadopago' as const;
  private readonly api = 'https://api.mercadopago.com';

  constructor(private readonly cfg: { accessToken: string; webhookSecret: string; notificationUrl: string }) {}

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.api}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.cfg.accessToken}`,
        'Content-Type': 'application/json',
        // Mercado Pago deduplica por esta clave: un reintento nuestro no crea dos preferencias.
        ...(method === 'POST' ? { 'X-Idempotency-Key': randomUUID() } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10_000),
    });
    const json = (await res.json().catch(() => ({}))) as T & { message?: string };
    if (!res.ok) throw new Error(`Mercado Pago ${res.status}: ${json.message ?? 'respuesta inesperada'}`);
    return json;
  }

  async createCheckout(i: CheckoutInput): Promise<{ ref: string; checkoutUrl: string }> {
    const pref = await this.call<{ id: string; init_point: string }>('POST', '/checkout/preferences', {
      items: [{ id: i.bookingId, title: i.title, quantity: 1, unit_price: i.amountCents / 100, currency_id: 'ARS' }],
      external_reference: i.bookingId,
      ...(i.payerEmail ? { payer: { email: i.payerEmail } } : {}),
      back_urls: { success: i.returnUrl, pending: i.returnUrl, failure: i.returnUrl },
      auto_return: 'approved',
      notification_url: this.cfg.notificationUrl,
      expires: true,
      expiration_date_to: i.expiresAt.toISOString(),
      // Sin pagos en efectivo: no se acreditan a tiempo para una seña que vence en minutos.
      payment_methods: { excluded_payment_types: [{ id: 'ticket' }, { id: 'atm' }] },
    });
    return { ref: pref.id, checkoutUrl: pref.init_point };
  }

  async getPayment(paymentId: string): Promise<PaymentInfo> {
    const p = await this.call<{ id: number; status: string; external_reference: string | null; transaction_amount: number }>('GET', `/v1/payments/${encodeURIComponent(paymentId)}`);
    return { id: String(p.id), status: p.status, bookingId: p.external_reference, amountCents: Math.round(p.transaction_amount * 100) };
  }

  /**
   * Firma de Mercado Pago: `x-signature: ts=…,v1=…` con v1 = HMAC-SHA256(secreto, "id:{data.id};request-id:{x-request-id};ts:{ts};").
   * Las partes que no vienen en la notificación se omiten del manifiesto; el id va en minúsculas.
   */
  verifyWebhook(headers: Record<string, string | undefined>, dataId: string | undefined): boolean {
    const sig = headers['x-signature'];
    if (!sig) return false;
    const parts = Object.fromEntries(sig.split(',').map((kv) => kv.trim().split('=') as [string, string]));
    if (!parts['ts'] || !parts['v1']) return false;
    const manifest =
      (dataId ? `id:${dataId.toLowerCase()};` : '') + (headers['x-request-id'] ? `request-id:${headers['x-request-id']};` : '') + `ts:${parts['ts']};`;
    const expected = createHmac('sha256', this.cfg.webhookSecret).update(manifest).digest('hex');
    const a = Buffer.from(expected);
    const b = Buffer.from(parts['v1']);
    return a.length === b.length && timingSafeEqual(a, b);
  }
}

/**
 * Pago simulado: el "checkout" es una página propia (/pago-simulado/…) con un botón "Pagar".
 * Permite probar todo el circuito (seña, vencimiento, confirmación) sin cuenta de Mercado Pago.
 * Nunca se usa en producción si se configuró Mercado Pago.
 */
export class MockPaymentProvider implements PaymentProvider {
  readonly name = 'mock' as const;
  /** Pagos "aprobados" por el botón de la página simulada. */
  readonly approved = new Map<string, PaymentInfo>();

  async createCheckout(i: CheckoutInput): Promise<{ ref: string; checkoutUrl: string }> {
    const ref = `mock-${randomUUID()}`;
    const q = new URLSearchParams({ ref, monto: String(i.amountCents), back: i.returnUrl, titulo: i.title });
    return { ref, checkoutUrl: `${env.PUBLIC_WEB_URL}/pago-simulado/${i.bookingId}?${q}` };
  }

  async getPayment(paymentId: string): Promise<PaymentInfo> {
    const p = this.approved.get(paymentId);
    if (!p) throw new Error('Pago simulado inexistente');
    return p;
  }

  verifyWebhook(): boolean {
    return true;
  }

  /** Lo que haría Mercado Pago al aprobar: registra el pago (el servicio lo confirma enseguida). */
  approve(bookingId: string, amountCents: number): PaymentInfo {
    const p = { id: `mockpay-${randomUUID()}`, status: 'approved', bookingId, amountCents };
    this.approved.set(p.id, p);
    return p;
  }
}

let shared: PaymentProvider | undefined;
export function getPaymentProvider(): PaymentProvider {
  if (shared) return shared;
  if (env.PAYMENT_PROVIDER === 'mercadopago') {
    if (!env.MP_ACCESS_TOKEN || !env.MP_WEBHOOK_SECRET) throw new Error('PAYMENT_PROVIDER=mercadopago requiere MP_ACCESS_TOKEN y MP_WEBHOOK_SECRET');
    shared = new MercadoPagoProvider({
      accessToken: env.MP_ACCESS_TOKEN,
      webhookSecret: env.MP_WEBHOOK_SECRET,
      notificationUrl: `${env.PUBLIC_API_URL}/api/payments/webhook`,
    });
  } else {
    shared = new MockPaymentProvider();
  }
  return shared;
}
export const setPaymentProviderForTesting = (p: PaymentProvider | undefined): void => {
  shared = p;
};
