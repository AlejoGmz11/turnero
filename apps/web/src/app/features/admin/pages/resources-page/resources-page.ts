import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { AuthStore } from '../../../../core/auth/auth.store';
import type { AdminResource, AdminService, AvailabilityRule, Block } from '../../../../core/models/api.models';
import { Api } from '../../../../core/services/api.service';
import { ToastService } from '../../../../core/services/toast.service';
import { toApiError } from '../../../../core/util/api-error';
import { formatInstantLong, formatMoney, formatTime } from '../../../../core/util/tz';
import { BlockDialog } from '../../components/block-dialog';

type Tab = 'resources' | 'services' | 'blocks';
const WEEKDAYS = [
  { n: 1, label: 'Lunes' },
  { n: 2, label: 'Martes' },
  { n: 3, label: 'Miércoles' },
  { n: 4, label: 'Jueves' },
  { n: 5, label: 'Viernes' },
  { n: 6, label: 'Sábado' },
  { n: 7, label: 'Domingo' },
];
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$|^24:00$/;

@Component({
  selector: 'app-resources-page',
  imports: [BlockDialog],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="stack">
      <h1>Recursos, servicios y horarios</h1>
      <div class="chips" role="tablist">
        <button type="button" class="chip" role="tab" [attr.aria-pressed]="tab() === 'resources'" (click)="tab.set('resources')">Recursos y horarios</button>
        <button type="button" class="chip" role="tab" [attr.aria-pressed]="tab() === 'services'" (click)="tab.set('services')">Servicios</button>
        <button type="button" class="chip" role="tab" [attr.aria-pressed]="tab() === 'blocks'" (click)="tab.set('blocks')">Bloqueos</button>
      </div>

      @if (tab() === 'resources') {
        <section class="card stack">
          <h2>Nuevo recurso</h2>
          <div class="row">
            <input class="input grow" style="max-width: 260px" placeholder="Ej. Cancha 4 / Silla 2" aria-label="Nombre" [value]="newName()" (input)="newName.set($any($event.target).value)" />
            <input class="input grow" style="max-width: 320px" placeholder="Descripción (opcional)" aria-label="Descripción" [value]="newDesc()" (input)="newDesc.set($any($event.target).value)" />
            <button type="button" class="btn primary" [disabled]="!newName().trim()" (click)="createResource()">Agregar</button>
          </div>
        </section>

        @if (resources.error()) {
          <div class="notice error" role="alert">No pudimos cargar los recursos.</div>
        } @else if (resources.hasValue() && services.hasValue()) {
          @for (r of resources.value().resources; track r.id) {
            <section class="card stack">
              <div class="row between">
                <div>
                  <h2>{{ r.name }} @if (!r.active) { <span class="badge CANCELLED">Inactivo</span> }</h2>
                  @if (r.description) { <p class="small muted">{{ r.description }}</p> }
                </div>
                <div class="row">
                  <button type="button" class="btn sm" (click)="toggleEditor(r.id)">{{ editingId() === r.id ? 'Cerrar horarios' : 'Editar horarios' }}</button>
                  <button type="button" class="btn sm" [class.danger]="r.active" (click)="toggleActive(r)">{{ r.active ? 'Desactivar' : 'Activar' }}</button>
                </div>
              </div>

              <div class="stack sm">
                <span class="label">Servicios que presta</span>
                <div class="chips">
                  @for (s of services.value().services; track s.id) {
                    <button type="button" class="chip" [attr.aria-pressed]="r.serviceIds.includes(s.id)" (click)="toggleService(r, s.id)">{{ s.name }}</button>
                  }
                </div>
              </div>

              @if (editingId() === r.id) {
                <div class="stack sm">
                  <span class="label">Horario de atención (hora local del negocio, formato HH:MM; hasta 24:00)</span>
                  @if (rules.isLoading()) { <div class="skeleton" style="height: 120px"></div> }
                  @else if (rules.error()) { <div class="notice error" role="alert">No pudimos cargar los horarios.</div> }
                  @else {
                    <div class="table-wrap">
                      <table class="table">
                        <tbody>
                          @for (d of weekdays; track d.n) {
                            <tr>
                              <td style="width: 110px"><strong>{{ d.label }}</strong></td>
                              <td>
                                <div class="row">
                                  @for (row of rowsFor(d.n); track row.i) {
                                    <span class="row" style="gap: 4px">
                                      <input class="input" style="width: 74px" maxlength="5" aria-label="Desde" [value]="row.start" (change)="setRule(row.i, 'start', $any($event.target).value)" />
                                      –
                                      <input class="input" style="width: 74px" maxlength="5" aria-label="Hasta" [value]="row.end" (change)="setRule(row.i, 'end', $any($event.target).value)" />
                                      <button type="button" class="btn sm ghost" aria-label="Quitar franja" (click)="removeRule(row.i)">✕</button>
                                    </span>
                                  } @empty {
                                    <span class="muted small">Cerrado</span>
                                  }
                                  <button type="button" class="btn sm" (click)="addRule(d.n)">+ Franja</button>
                                  @if (rowsFor(d.n).length > 0) { <button type="button" class="btn sm ghost" (click)="copyToAll(d.n)">Copiar a todos los días</button> }
                                </div>
                              </td>
                            </tr>
                          }
                        </tbody>
                      </table>
                    </div>
                    <div class="row">
                      <button type="button" class="btn primary" [disabled]="savingRules()" (click)="saveRules(r.id)">{{ savingRules() ? 'Guardando…' : 'Guardar horarios' }}</button>
                      <span class="small muted">Los turnos ya reservados no se tocan; el cambio rige para nuevas reservas.</span>
                    </div>
                  }
                </div>
              }
            </section>
          } @empty {
            <p class="empty card">Todavía no hay recursos.</p>
          }
        } @else {
          <div class="skeleton" style="height: 160px"></div>
        }
      }

      @if (tab() === 'services') {
        <section class="card stack">
          <h2>Nuevo servicio</h2>
          <div class="row">
            <input class="input grow" style="max-width: 240px" placeholder="Nombre (ej. Corte)" aria-label="Nombre" [value]="svcName()" (input)="svcName.set($any($event.target).value)" />
            <input class="input" style="width: 130px" type="number" min="5" step="5" placeholder="Minutos" aria-label="Duración en minutos" [value]="svcMinutes()" (input)="svcMinutes.set($any($event.target).value)" />
            <input class="input" style="width: 150px" type="number" min="0" step="100" placeholder="Precio $" aria-label="Precio en pesos" [value]="svcPrice()" (input)="svcPrice.set($any($event.target).value)" />
            <button type="button" class="btn primary" [disabled]="!svcName().trim() || !svcMinutes()" (click)="createService()">Agregar</button>
          </div>
        </section>
        <section class="card flat">
          @if (services.hasValue()) {
            <div class="table-wrap">
              <table class="table">
                <thead><tr><th>Servicio</th><th>Duración (min)</th><th>Precio ($)</th><th>Seña online ($)</th><th>Estado</th></tr></thead>
                <tbody>
                  @for (s of services.value().services; track s.id) {
                    <tr>
                      <td><input class="input" [value]="s.name" aria-label="Nombre" (change)="saveService(s, { name: $any($event.target).value })" /></td>
                      <td><input class="input" style="width: 100px" type="number" min="5" max="480" step="5" [value]="s.durationMinutes" aria-label="Duración" (change)="saveService(s, { durationMinutes: +$any($event.target).value })" /></td>
                      <td><input class="input" style="width: 130px" type="number" min="0" step="100" [value]="s.priceCents / 100" aria-label="Precio" (change)="saveService(s, { priceCents: Math.round(+$any($event.target).value * 100) })" /></td>
                      <td><input class="input" style="width: 130px" type="number" min="0" step="100" [value]="s.depositCents / 100" aria-label="Seña online" title="0 = sin seña. Con seña, el turno se confirma solo cuando se paga." (change)="saveService(s, { depositCents: Math.round(+$any($event.target).value * 100) })" /></td>
                      <td><button type="button" class="btn sm" [class.danger]="s.active" (click)="saveService(s, { active: !s.active })">{{ s.active ? 'Desactivar' : 'Activar' }}</button></td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            <p class="small muted" style="margin-top: 10px">Cambiar la duración no afecta a los turnos ya tomados. Para que un recurso preste un servicio nuevo, marcalo en "Recursos y horarios". Con seña online, la reserva retiene el horario unos minutos y se confirma sola al pagarse.</p>
          }
        </section>
      }

      @if (tab() === 'blocks') {
        <div class="row between">
          <p class="muted">Bloqueos futuros (feriados, mantenimiento, descansos). Bloquean el horario para nuevas reservas.</p>
          <button type="button" class="btn primary" (click)="newBlock.set(true)">Bloquear horario</button>
        </div>
        <section class="card flat">
          @if (blocks.hasValue()) {
            @if (blocks.value().blocks.length === 0) { <p class="empty">No hay bloqueos próximos.</p> }
            @else {
              <div class="table-wrap">
                <table class="table">
                  <thead><tr><th>Recurso</th><th>Cuándo</th><th>Motivo</th><th></th></tr></thead>
                  <tbody>
                    @for (b of blocks.value().blocks; track b.id) {
                      <tr>
                        <td>{{ b.resourceName }}</td>
                        <td>{{ when(b.startAt) }} – {{ time(b.endAt) }}</td>
                        <td class="muted">{{ b.reason ?? '—' }}</td>
                        <td><button type="button" class="btn sm danger" (click)="removeBlock(b)">Quitar</button></td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            }
          }
        </section>
      }
    </div>

    @if (newBlock() && resources.hasValue()) {
      <app-block-dialog [resources]="resources.value().resources" [timezone]="tz()" (closed)="newBlock.set(false)" (changed)="blocks.reload()" />
    }
  `,
})
export class ResourcesPage {
  private readonly auth = inject(AuthStore);
  private readonly api = inject(Api);
  private readonly toast = inject(ToastService);

  protected readonly Math = Math;
  protected readonly weekdays = WEEKDAYS;
  protected readonly tz = computed(() => this.auth.user()?.business.timezone ?? 'America/Argentina/Cordoba');
  protected readonly tab = signal<Tab>('resources');

  protected readonly resources = httpResource<{ resources: AdminResource[] }>(() => '/api/admin/resources');
  protected readonly services = httpResource<{ services: AdminService[] }>(() => '/api/admin/services');
  protected readonly blocks = httpResource<{ blocks: Block[] }>(() => ({ url: '/api/admin/blocks', params: { from: new Date().toISOString() } }));

  // ── Recursos ──
  protected readonly newName = signal('');
  protected readonly newDesc = signal('');

  protected async createResource(): Promise<void> {
    await this.attempt(async () => {
      const serviceIds = this.services.hasValue() ? this.services.value().services.filter((s) => s.active).map((s) => s.id) : [];
      await this.api.createResource({ name: this.newName().trim(), serviceIds, ...(this.newDesc().trim() ? { description: this.newDesc().trim() } : {}) });
      this.newName.set('');
      this.newDesc.set('');
      this.resources.reload();
    }, 'Recurso creado. Cargale sus horarios de atención.');
  }

  protected async toggleActive(r: AdminResource): Promise<void> {
    await this.attempt(async () => {
      await this.api.updateResource(r.id, { active: !r.active });
      this.resources.reload();
    }, r.active ? 'Recurso desactivado: ya no recibe reservas.' : 'Recurso activado.');
  }

  protected async toggleService(r: AdminResource, serviceId: string): Promise<void> {
    const next = r.serviceIds.includes(serviceId) ? r.serviceIds.filter((id) => id !== serviceId) : [...r.serviceIds, serviceId];
    await this.attempt(async () => {
      await this.api.updateResource(r.id, { serviceIds: next });
      this.resources.reload();
    }, 'Servicios actualizados.');
  }

  // ── Editor de horarios ──
  protected readonly editingId = signal<string | null>(null);
  protected readonly savingRules = signal(false);
  protected readonly rules = httpResource<{ rules: AvailabilityRule[] }>(() => (this.editingId() ? `/api/admin/resources/${this.editingId()}/availability` : undefined));
  /** Borrador editable que se reinicia cada vez que llegan las franjas guardadas. */
  protected readonly draft = linkedSignal<AvailabilityRule[]>(() => (this.rules.hasValue() ? this.rules.value().rules.map((r) => ({ ...r })) : []));

  protected toggleEditor(id: string): void {
    this.editingId.update((cur) => (cur === id ? null : id));
  }
  protected rowsFor(weekday: number) {
    return this.draft()
      .map((r, i) => ({ ...r, i }))
      .filter((r) => r.weekday === weekday);
  }
  protected addRule(weekday: number): void {
    this.draft.update((d) => [...d, { weekday, start: '09:00', end: '13:00' }]);
  }
  protected removeRule(index: number): void {
    this.draft.update((d) => d.filter((_, i) => i !== index));
  }
  protected setRule(index: number, field: 'start' | 'end', value: string): void {
    this.draft.update((d) => d.map((r, i) => (i === index ? { ...r, [field]: value.trim() } : r)));
  }
  protected copyToAll(weekday: number): void {
    this.draft.update((d) => {
      const source = d.filter((r) => r.weekday === weekday);
      return WEEKDAYS.flatMap((w) => source.map((r) => ({ ...r, weekday: w.n })));
    });
  }
  protected async saveRules(resourceId: string): Promise<void> {
    const bad = this.draft().find((r) => !TIME_RE.test(r.start) || !TIME_RE.test(r.end));
    if (bad) {
      this.toast.error(`Horario inválido (${bad.start}–${bad.end}). Usá el formato HH:MM, por ejemplo 09:00.`);
      return;
    }
    this.savingRules.set(true);
    await this.attempt(async () => {
      await this.api.replaceRules(resourceId, [...this.draft()].sort((a, b) => a.weekday - b.weekday || a.start.localeCompare(b.start)));
      this.rules.reload();
    }, 'Horarios guardados.');
    this.savingRules.set(false);
  }

  // ── Servicios ──
  protected readonly svcName = signal('');
  protected readonly svcMinutes = signal('30');
  protected readonly svcPrice = signal('0');

  protected async createService(): Promise<void> {
    await this.attempt(async () => {
      await this.api.createService({ name: this.svcName().trim(), durationMinutes: Number(this.svcMinutes()), priceCents: Math.round(Number(this.svcPrice() || 0) * 100) });
      this.svcName.set('');
      this.services.reload();
    }, 'Servicio creado. Asignalo a los recursos que lo presten.');
  }

  protected async saveService(s: AdminService, patch: Partial<Pick<AdminService, 'name' | 'durationMinutes' | 'priceCents' | 'depositCents' | 'active'>>): Promise<void> {
    await this.attempt(async () => {
      await this.api.updateService(s.id, patch);
      this.services.reload();
    }, 'Guardado.');
  }

  // ── Bloqueos ──
  protected readonly newBlock = signal(false);
  protected async removeBlock(b: Block): Promise<void> {
    await this.attempt(async () => {
      await this.api.deleteBlock(b.id);
      this.blocks.reload();
    }, 'Bloqueo quitado.');
  }

  private async attempt(action: () => Promise<void>, success: string): Promise<void> {
    try {
      await action();
      this.toast.success(success);
    } catch (err) {
      this.toast.error(toApiError(err).message);
    }
  }

  protected when(iso: string): string {
    return formatInstantLong(iso, this.tz());
  }
  protected time(iso: string): string {
    return formatTime(iso, this.tz());
  }
  protected money = formatMoney;
}
