import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { Api } from '../../../../core/services/api.service';
import { toApiError } from '../../../../core/util/api-error';
import { formatMoney } from '../../../../core/util/tz';

/**
 * Checkout SIMULADO (PAYMENT_PROVIDER=mock): hace de Mercado Pago en desarrollo y en la demo, para
 * probar el circuito de la seña sin credenciales. Con Mercado Pago real, el cliente nunca llega acá.
 */
@Component({
  selector: 'app-mock-checkout-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="container stack" style="max-width: 460px">
      <div class="sandbox">Modo demo · pago simulado, no se cobra nada</div>
      <section class="card stack checkout">
        <span class="eyebrow">Pagar seña</span>
        <h1>{{ money(+(monto() ?? 0)) }}</h1>
        <p class="muted">{{ titulo() }}</p>
        @if (error()) { <div class="notice error" role="alert">{{ error() }}</div> }
        <button type="button" class="btn primary block" [disabled]="busy()" (click)="approve()">{{ busy() ? 'Procesando…' : 'Pagar' }}</button>
        <a class="small" [href]="safeBack()">Volver sin pagar</a>
      </section>
    </main>
  `,
  styles: `
    .sandbox { text-align: center; font-size: 0.8rem; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: var(--accent-text); border: 1.5px dashed var(--accent); border-radius: 999px; padding: 6px 12px; }
    .checkout h1 { font-size: 3rem; }
    .checkout a { text-align: center; }
  `,
})
export class MockCheckoutPage {
  readonly id = input.required<string>();
  readonly ref = input<string>();
  readonly monto = input<string>();
  readonly titulo = input<string>();
  readonly back = input<string>('/');

  private readonly api = inject(Api);
  protected readonly money = formatMoney;
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  /** El "back" viaja en la URL: solo se acepta si es de esta misma app (evita redirecciones abiertas). */
  protected safeBack(): string {
    try {
      const url = new URL(this.back() ?? '/', location.origin);
      return url.origin === location.origin ? url.href : '/';
    } catch {
      return '/';
    }
  }

  protected async approve(): Promise<void> {
    this.busy.set(true);
    try {
      await this.api.approveMockPayment(this.id(), this.ref() ?? '');
      location.assign(this.safeBack());
    } catch (err) {
      this.error.set(toApiError(err).message);
      this.busy.set(false);
    }
  }
}
