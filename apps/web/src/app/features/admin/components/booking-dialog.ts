import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import { Api } from '../../../core/services/api.service';
import { ToastService } from '../../../core/services/toast.service';
import type { Availability, Booking } from '../../../core/models/api.models';
import { isStaleSlot, toApiError } from '../../../core/util/api-error';
import { formatInstantLong, formatTime, localDateOf, todayIn } from '../../../core/util/tz';
import { Dialog } from '../../../shared/components/dialog';
import { StatusBadge } from '../../../shared/components/status-badge';
import { DayStrip } from '../../booking/components/day-strip';
import { SlotGrid } from '../../booking/components/slot-grid';

/** Detalle de un turno con sus acciones: confirmar, reprogramar y cancelar. */
@Component({
  selector: 'app-booking-dialog',
  imports: [Dialog, StatusBadge, DayStrip, SlotGrid],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .series { color: var(--accent-text); font-weight: 600; }
  `,
  template: `
    <app-dialog title="Detalle del turno" (closed)="closed.emit()">
      <div class="stack">
        <div class="row between">
          <strong>{{ booking().serviceName }} · {{ booking().resourceName }}</strong>
          <app-status-badge [status]="booking().status" />
        </div>
        <div>{{ when(booking().startAt) }} – {{ time(booking().endAt) }}</div>
        <div class="stack sm small">
          <div><span class="muted">Cliente:</span> {{ booking().customer.name }}</div>
          @if (booking().customer.phone) { <div><span class="muted">Celular:</span> {{ booking().customer.phone }}</div> }
          @if (booking().customer.email) { <div><span class="muted">Email:</span> {{ booking().customer.email }}</div> }
          @if (booking().notes) { <div><span class="muted">Comentarios:</span> {{ booking().notes }}</div> }
          <div class="muted">Cargado por {{ booking().source === 'OWNER' ? 'el negocio' : 'el cliente' }}</div>
          @if (booking().seriesId) { <div class="series">↻ Turno fijo: se repite todas las semanas a esta hora</div> }
        </div>

        @if (rescheduling()) {
          <div class="stack">
            <h3>Nuevo horario</h3>
            <app-day-strip [start]="today()" [count]="21" [selected]="date()" (pick)="date.set($event); selectedStart.set(null)" />
            <app-slot-grid [slots]="slots()" [timezone]="timezone()" [selected]="selectedStart()" [loading]="availability.isLoading()" (pick)="selectedStart.set($event)" />
            <div class="row">
              <button type="button" class="btn primary" [disabled]="!selectedStart() || busy()" (click)="reschedule()">Mover turno</button>
              <button type="button" class="btn ghost" (click)="rescheduling.set(false)">Volver</button>
            </div>
          </div>
        } @else if (booking().status !== 'CANCELLED') {
          <div class="row">
            @if (booking().status === 'PENDING') {
              <button type="button" class="btn primary" [disabled]="busy()" (click)="confirm()">Confirmar</button>
            }
            <button type="button" class="btn" [disabled]="busy()" (click)="rescheduling.set(true)">Reprogramar</button>
            <button type="button" class="btn danger" [disabled]="busy()" (click)="cancel()">{{ booking().seriesId ? 'Cancelar solo esta semana' : 'Cancelar turno' }}</button>
            @if (booking().seriesId) {
              <button type="button" class="btn danger" [disabled]="busy()" (click)="cancelSeries()">Cancelar el turno fijo</button>
            }
          </div>
        }
      </div>
    </app-dialog>
  `,
})
export class BookingDialog {
  readonly booking = input.required<Booking>();
  readonly timezone = input.required<string>();
  readonly slug = input.required<string>();
  readonly closed = output<void>();
  /** Se emite cuando algo cambió y las listas deben recargarse. */
  readonly changed = output<void>();

  private readonly api = inject(Api);
  private readonly toast = inject(ToastService);

  protected readonly busy = signal(false);
  protected readonly rescheduling = signal(false);
  protected readonly selectedStart = signal<string | null>(null);
  protected readonly today = computed(() => todayIn(this.timezone()));
  /** Arranca en el día del turno actual (o en hoy si ya pasó). */
  protected readonly date = linkedSignal<string | null>(() => {
    const current = localDateOf(this.booking().startAt, this.timezone());
    return current < this.today() ? this.today() : current;
  });

  protected readonly availability = httpResource<Availability>(() => {
    if (!this.rescheduling()) return undefined;
    const b = this.booking();
    const date = this.date() ?? this.today();
    return `/api/public/${this.slug()}/availability?serviceId=${b.serviceId}&date=${date}&resourceId=${b.resourceId}`;
  });
  protected readonly slots = computed(() => (this.availability.hasValue() ? (this.availability.value().resources[0]?.slots ?? []) : []));

  protected async confirm(): Promise<void> {
    await this.run(() => this.api.confirmBooking(this.booking().id), 'Turno confirmado.');
  }
  protected async cancel(): Promise<void> {
    await this.run(() => this.api.cancelBooking(this.booking().id), 'Turno cancelado. El horario quedó libre.');
  }
  protected async cancelSeries(): Promise<void> {
    if (!confirm('¿Cancelar todas las semanas que todavía no pasaron? Los horarios quedan libres.')) return;
    await this.run(async () => {
      const r = await this.api.cancelSeries(this.booking().seriesId!);
      this.toast.info(`Se liberaron ${r.cancelled} semana(s).`);
    }, 'Turno fijo cancelado.');
  }
  protected async reschedule(): Promise<void> {
    const startAt = this.selectedStart();
    if (startAt) await this.run(() => this.api.rescheduleBooking(this.booking().id, startAt), 'Turno reprogramado.');
  }

  private async run(action: () => Promise<unknown>, success: string): Promise<void> {
    this.busy.set(true);
    try {
      await action();
      this.toast.success(success);
      this.changed.emit();
      this.closed.emit();
    } catch (err) {
      const e = toApiError(err);
      this.toast.error(e.message);
      if (isStaleSlot(e)) {
        this.selectedStart.set(null);
        this.availability.reload();
      }
    } finally {
      this.busy.set(false);
    }
  }

  protected when(iso: string): string {
    return formatInstantLong(iso, this.timezone());
  }
  protected time(iso: string): string {
    return formatTime(iso, this.timezone());
  }
}
