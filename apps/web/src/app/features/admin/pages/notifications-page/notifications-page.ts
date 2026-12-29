import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { AuthStore } from '../../../../core/auth/auth.store';
import type { NotificationItem, NotificationStatus } from '../../../../core/models/api.models';
import { Api } from '../../../../core/services/api.service';
import { ToastService } from '../../../../core/services/toast.service';
import { toApiError } from '../../../../core/util/api-error';
import { formatInstantLong } from '../../../../core/util/tz';
import { StatusBadge } from '../../../../shared/components/status-badge';

const SKIP_REASONS: Record<string, string> = {
  booking_cancelled: 'El turno fue cancelado',
  booking_not_confirmed: 'El turno no estaba confirmado',
  booking_started: 'El turno ya empezó',
  window_passed: 'Ya pasó el momento del recordatorio',
  no_contact: 'Sin dato de contacto',
};

@Component({
  selector: 'app-notifications-page',
  imports: [StatusBadge],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="stack">
      <div class="row between">
        <h1>Recordatorios</h1>
        <button type="button" class="btn" [disabled]="running()" (click)="runNow()">{{ running() ? 'Ejecutando…' : 'Ejecutar worker ahora' }}</button>
      </div>
      <p class="muted">
        Cada turno agenda recordatorios 24 h y 2 h antes por email y WhatsApp. Un worker los envía y registra el resultado;
        si el proveedor falla, reintenta con espera creciente. Si el turno se cancela, se omiten.
      </p>

      <div class="chips" role="group" aria-label="Estado">
        @for (o of options; track o.value) {
          <button type="button" class="chip" [attr.aria-pressed]="status() === o.value" (click)="status.set(o.value)">{{ o.label }}</button>
        }
      </div>

      <section class="card flat">
        @if (list.error()) {
          <div class="notice error" role="alert">No pudimos cargar las notificaciones. <button type="button" class="btn sm" (click)="list.reload()">Reintentar</button></div>
        } @else if (list.isLoading()) {
          <div class="skeleton" style="height: 220px"></div>
        } @else if (list.hasValue()) {
          @if (list.value().notifications.length === 0) {
            <p class="empty">Todavía no hay recordatorios con este filtro.</p>
          } @else {
            <div class="table-wrap">
              <table class="table">
                <thead><tr><th>Se envía</th><th>Tipo</th><th>Canal</th><th>Cliente / turno</th><th>Estado</th><th>Detalle</th><th></th></tr></thead>
                <tbody>
                  @for (n of list.value().notifications; track n.id) {
                    <tr>
                      <td class="nowrap">{{ when(n.scheduledFor) }}</td>
                      <td>{{ n.kind === 'REMINDER_24H' ? '24 h antes' : n.kind === 'REMINDER_2H' ? '2 h antes' : 'Lista de espera' }}</td>
                      <td>{{ n.channel === 'EMAIL' ? 'Email' : 'WhatsApp' }}</td>
                      <td>{{ n.customerName }}<div class="small muted">turno {{ when(n.bookingStartAt) }}</div></td>
                      <td><app-status-badge [status]="n.status" /></td>
                      <td class="small">
                        @if (n.status === 'FAILED') { <span class="muted">{{ n.attempts }} intento(s): {{ n.lastError }}</span> }
                        @else if (n.status === 'SKIPPED') { <span class="muted">{{ skipReason(n.skipReason) }}</span> }
                        @else if (n.status === 'SENT') { <span class="muted">Enviado {{ when(n.sentAt!) }}</span> }
                      </td>
                      <td>@if (n.status === 'FAILED') { <button type="button" class="btn sm" (click)="retry(n)">Reintentar</button> }</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        }
      </section>
    </div>
  `,
})
export class NotificationsPage {
  private readonly auth = inject(AuthStore);
  private readonly api = inject(Api);
  private readonly toast = inject(ToastService);

  protected readonly tz = computed(() => this.auth.user()?.business.timezone ?? 'America/Argentina/Cordoba');
  protected readonly options: { value: '' | NotificationStatus; label: string }[] = [
    { value: '', label: 'Todos' },
    { value: 'PENDING', label: 'Pendientes' },
    { value: 'SENT', label: 'Enviados' },
    { value: 'FAILED', label: 'Fallidos' },
    { value: 'SKIPPED', label: 'Omitidos' },
  ];
  protected readonly status = signal<'' | NotificationStatus>('');
  protected readonly running = signal(false);

  protected readonly list = httpResource<{ notifications: NotificationItem[] }>(() => ({
    url: '/api/admin/notifications',
    params: { limit: 200, ...(this.status() ? { status: this.status() } : {}) },
  }));

  protected async runNow(): Promise<void> {
    this.running.set(true);
    try {
      const { summary } = await this.api.runWorker();
      this.toast.info(`Worker: ${summary.sent} enviado(s), ${summary.failed} fallido(s), ${summary.skipped} omitido(s).`);
      this.list.reload();
    } catch (err) {
      this.toast.error(toApiError(err).message);
    } finally {
      this.running.set(false);
    }
  }

  protected async retry(n: NotificationItem): Promise<void> {
    try {
      await this.api.retryNotification(n.id);
      this.toast.success('Reintento programado. Se envía en el próximo ciclo del worker.');
      this.list.reload();
    } catch (err) {
      this.toast.error(toApiError(err).message);
    }
  }

  protected when(iso: string): string {
    return formatInstantLong(iso, this.tz());
  }
  protected skipReason(code: string | null): string {
    return code ? (SKIP_REASONS[code] ?? code) : '';
  }
}
