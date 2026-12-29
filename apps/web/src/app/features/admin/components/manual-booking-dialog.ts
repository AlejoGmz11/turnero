import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { FormField, FormRoot, form } from '@angular/forms/signals';
import { Api } from '../../../core/services/api.service';
import { ToastService } from '../../../core/services/toast.service';
import type { AdminResource, AdminService, Availability } from '../../../core/models/api.models';
import { isStaleSlot, toApiError } from '../../../core/util/api-error';
import { formatDateLong, localDateOf, todayIn } from '../../../core/util/tz';
import { Dialog } from '../../../shared/components/dialog';
import { DayStrip } from '../../booking/components/day-strip';
import { SlotGrid } from '../../booking/components/slot-grid';
import { customerSchema, emptyCustomer, toCustomerPayload } from '../../booking/customer.schema';

/** Carga de un turno por el dueño (teléfono, mostrador): nace CONFIRMED y valida las mismas reglas que el público. */
@Component({
  selector: 'app-manual-booking-dialog',
  imports: [Dialog, DayStrip, SlotGrid, FormField, FormRoot],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .repeat { display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: center; padding: 12px 14px; border: 1px dashed var(--line); border-radius: 12px; }
    .check { display: flex; gap: 8px; align-items: center; font-weight: 600; }
    .check input { width: 18px; height: 18px; accent-color: var(--accent); }
    .weeks { display: flex; gap: 8px; align-items: center; }
    .weeks .input { width: 80px; }
    .repeat .small { flex-basis: 100%; }
  `,
  template: `
    <app-dialog title="Nueva reserva" (closed)="closed.emit()">
      <div class="stack">
        <div class="form-grid">
          <div class="field">
            <label for="m-service">Servicio</label>
            <select id="m-service" class="input" (change)="serviceId.set($any($event.target).value); selectedStart.set(null)">
              <option value="" [selected]="!serviceId()">Elegí…</option>
              @for (s of services(); track s.id) { <option [value]="s.id" [selected]="s.id === serviceId()">{{ s.name }} ({{ s.durationMinutes }} min)</option> }
            </select>
          </div>
          <div class="field">
            <label for="m-resource">Recurso</label>
            <select id="m-resource" class="input" (change)="resourceId.set($any($event.target).value); selectedStart.set(null)">
              <option value="" [selected]="!resourceId()">Elegí…</option>
              @for (r of resourceOptions(); track r.id) { <option [value]="r.id" [selected]="r.id === resourceId()">{{ r.name }}</option> }
            </select>
          </div>
        </div>

        @if (serviceId() && resourceId()) {
          <app-day-strip [start]="today()" [count]="21" [selected]="date()" (pick)="date.set($event); selectedStart.set(null)" />
          <app-slot-grid [slots]="slots()" [timezone]="timezone()" [selected]="selectedStart()" [loading]="availability.isLoading()" (pick)="selectedStart.set($event)" />
        }

        @if (selectedStart()) {
          <form [formRoot]="customerForm" class="stack" novalidate>
            <div class="form-grid">
              <div class="field">
                <label for="mc-name">Nombre</label>
                <input id="mc-name" class="input" [formField]="customerForm.name" />
                @if (customerForm.name().touched() && customerForm.name().invalid()) { <span class="field-error">{{ customerForm.name().errors()[0].message }}</span> }
              </div>
              <div class="field">
                <label for="mc-phone">Celular</label>
                <input id="mc-phone" class="input" type="tel" [formField]="customerForm.phone" />
                @if (customerForm.phone().touched() && customerForm.phone().invalid()) { <span class="field-error">{{ customerForm.phone().errors()[0].message }}</span> }
              </div>
              <div class="field">
                <label for="mc-email">Email</label>
                <input id="mc-email" class="input" type="email" [formField]="customerForm.email" />
                @if (customerForm.email().touched() && customerForm.email().invalid()) { <span class="field-error">{{ customerForm.email().errors()[0].message }}</span> }
              </div>
            </div>
            <!-- Turno fijo: la misma hora todas las semanas (típico de las canchas). -->
            <div class="repeat">
              <label class="check"><input type="checkbox" [checked]="repeat()" (change)="repeat.set($any($event.target).checked)" /> Repetir todas las semanas</label>
              @if (repeat()) {
                <label class="weeks">durante <input class="input" type="number" min="2" max="52" [value]="weeks()" (input)="weeks.set(+$any($event.target).value)" /> semanas</label>
                <span class="small muted">Las semanas que ya estén ocupadas o bloqueadas se saltean y te avisamos cuáles.</span>
              }
            </div>
            <button type="submit" class="btn primary" [disabled]="customerForm().submitting()">
              {{ customerForm().submitting() ? 'Guardando…' : repeat() ? 'Crear turno fijo (' + weeks() + ' semanas)' : 'Crear reserva' }}
            </button>
          </form>
        }
      </div>
    </app-dialog>
  `,
})
export class ManualBookingDialog {
  readonly services = input.required<AdminService[]>();
  readonly resources = input.required<AdminResource[]>();
  readonly timezone = input.required<string>();
  readonly slug = input.required<string>();
  readonly closed = output<void>();
  readonly changed = output<void>();

  private readonly api = inject(Api);
  private readonly toast = inject(ToastService);

  protected readonly serviceId = signal('');
  protected readonly resourceId = signal('');
  protected readonly date = signal<string | null>(null);
  protected readonly selectedStart = signal<string | null>(null);
  protected readonly today = computed(() => todayIn(this.timezone()));
  protected readonly repeat = signal(false);
  protected readonly weeks = signal(8);

  protected readonly resourceOptions = computed(() =>
    this.resources().filter((r) => r.active && (!this.serviceId() || r.serviceIds.includes(this.serviceId()))),
  );

  protected readonly availability = httpResource<Availability>(() => {
    if (!this.serviceId() || !this.resourceId()) return undefined;
    const date = this.date() ?? this.today();
    return `/api/public/${this.slug()}/availability?serviceId=${this.serviceId()}&date=${date}&resourceId=${this.resourceId()}`;
  });
  protected readonly slots = computed(() => (this.availability.hasValue() ? (this.availability.value().resources[0]?.slots ?? []) : []));

  private readonly model = signal(emptyCustomer());
  protected readonly customerForm = form(this.model, customerSchema, {
    submission: {
      action: async () => {
        const startAt = this.selectedStart();
        if (!startAt) return undefined;
        try {
          const body = { resourceId: this.resourceId(), serviceId: this.serviceId(), startAt, ...toCustomerPayload(this.model()) };
          if (this.repeat()) {
            const weeks = Math.min(52, Math.max(2, Math.round(this.weeks() || 2)));
            const res = await this.api.createSeries({ ...body, weeks });
            const skipped = res.skipped.map((s) => formatDateLong(localDateOf(s.startAt, this.timezone())));
            this.toast.success(`Turno fijo creado: ${res.created.length} semanas.`);
            if (skipped.length) this.toast.info(`Se saltearon ${skipped.length} semana(s) ocupadas: ${skipped.join(', ')}.`);
          } else {
            await this.api.createManualBooking(body);
            this.toast.success('Reserva creada y confirmada.');
          }
          this.changed.emit();
          this.closed.emit();
        } catch (err) {
          const e = toApiError(err);
          this.toast.error(e.message);
          if (isStaleSlot(e)) {
            this.selectedStart.set(null);
            this.availability.reload();
          }
        }
        return undefined;
      },
    },
  });
}
