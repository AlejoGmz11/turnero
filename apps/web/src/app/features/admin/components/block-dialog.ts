import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import { Api } from '../../../core/services/api.service';
import { ToastService } from '../../../core/services/toast.service';
import type { AdminResource } from '../../../core/models/api.models';
import { toApiError } from '../../../core/util/api-error';
import { localToInstant, todayIn } from '../../../core/util/tz';
import { Dialog } from '../../../shared/components/dialog';

/** Bloquea un recurso por un rango (feriado, mantenimiento, descanso). Las horas se interpretan en la zona del negocio. */
@Component({
  selector: 'app-block-dialog',
  imports: [Dialog],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-dialog title="Bloquear horario" (closed)="closed.emit()">
      <div class="stack">
        <div class="form-grid">
          <div class="field">
            <label for="b-resource">Recurso</label>
            <select id="b-resource" class="input" (change)="resourceId.set($any($event.target).value)">
              <option value="" [selected]="!resourceId()">Elegí…</option>
              @for (r of resources(); track r.id) { <option [value]="r.id" [selected]="r.id === resourceId()">{{ r.name }}</option> }
            </select>
          </div>
          <div class="field">
            <label for="b-date">Día</label>
            <input id="b-date" class="input" type="date" [value]="date()" (input)="date.set($any($event.target).value)" />
          </div>
          <div class="field">
            <label for="b-from">Desde</label>
            <input id="b-from" class="input" type="time" [value]="from()" (input)="from.set($any($event.target).value)" />
          </div>
          <div class="field">
            <label for="b-to">Hasta</label>
            <input id="b-to" class="input" type="time" [value]="to()" (input)="to.set($any($event.target).value)" />
          </div>
        </div>
        <div class="field">
          <label for="b-reason">Motivo (opcional)</label>
          <input id="b-reason" class="input" maxlength="200" [value]="reason()" (input)="reason.set($any($event.target).value)" />
        </div>
        @if (problem()) { <div class="notice error" role="alert">{{ problem() }}</div> }
        <div class="row">
          <button type="button" class="btn primary" [disabled]="!valid() || busy()" (click)="save()">Bloquear</button>
          <button type="button" class="btn ghost" (click)="closed.emit()">Cancelar</button>
        </div>
      </div>
    </app-dialog>
  `,
})
export class BlockDialog {
  readonly resources = input.required<AdminResource[]>();
  readonly timezone = input.required<string>();
  readonly presetResourceId = input<string>('');
  readonly presetDate = input<string>('');
  readonly closed = output<void>();
  readonly changed = output<void>();

  private readonly api = inject(Api);
  private readonly toast = inject(ToastService);

  // Valores iniciales derivados de los inputs; el usuario puede pisarlos.
  protected readonly resourceId = linkedSignal(() => this.presetResourceId());
  protected readonly date = linkedSignal(() => this.presetDate() || todayIn(this.timezone()));
  protected readonly from = signal('09:00');
  protected readonly to = signal('10:00');
  protected readonly reason = signal('');
  protected readonly busy = signal(false);
  protected readonly problem = signal<string | null>(null);

  protected readonly valid = computed(() => !!this.resourceId() && !!this.date() && !!this.from() && !!this.to() && this.from() < this.to());

  protected async save(): Promise<void> {
    this.busy.set(true);
    this.problem.set(null);
    try {
      await this.api.createBlock({
        resourceId: this.resourceId(),
        startAt: localToInstant(this.date(), this.from(), this.timezone()).toISOString(),
        endAt: localToInstant(this.date(), this.to(), this.timezone()).toISOString(),
        ...(this.reason().trim() ? { reason: this.reason().trim() } : {}),
      });
      this.toast.success('Horario bloqueado.');
      this.changed.emit();
      this.closed.emit();
    } catch (err) {
      const e = toApiError(err);
      // Si pisa turnos vigentes, se explica qué hacer antes de insistir.
      this.problem.set(e.message);
    } finally {
      this.busy.set(false);
    }
  }
}
