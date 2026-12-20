import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { AuthStore } from '../../../../core/auth/auth.store';
import type { Booking, BookingList, BookingStatus } from '../../../../core/models/api.models';
import { Api } from '../../../../core/services/api.service';
import { ToastService } from '../../../../core/services/toast.service';
import { toApiError } from '../../../../core/util/api-error';
import { formatInstantLong, formatTime } from '../../../../core/util/tz';
import { StatusBadge } from '../../../../shared/components/status-badge';
import { BookingDialog } from '../../components/booking-dialog';

const PAGE_SIZE = 20;

@Component({
  selector: 'app-bookings-page',
  imports: [StatusBadge, BookingDialog],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="stack">
      <h1>Reservas</h1>
      <div class="row">
        <div class="chips" role="group" aria-label="Estado">
          @for (o of statusOptions; track o.value) {
            <button type="button" class="chip" [attr.aria-pressed]="status() === o.value" (click)="setStatus(o.value)">{{ o.label }}</button>
          }
        </div>
        <div class="chips" role="group" aria-label="Alcance">
          <button type="button" class="chip" [attr.aria-pressed]="scope() === 'upcoming'" (click)="setScope('upcoming')">Próximas</button>
          <button type="button" class="chip" [attr.aria-pressed]="scope() === 'all'" (click)="setScope('all')">Todas</button>
        </div>
        <input class="input grow" style="max-width: 280px" type="search" placeholder="Buscar por nombre, email o celular" aria-label="Buscar" (input)="onSearch($any($event.target).value)" />
      </div>

      <section class="card flat">
        @if (list.error()) {
          <div class="notice error" role="alert">No pudimos cargar las reservas. <button type="button" class="btn sm" (click)="list.reload()">Reintentar</button></div>
        } @else if (list.isLoading()) {
          <div class="skeleton" style="height: 240px"></div>
        } @else if (list.hasValue()) {
          @if (list.value().items.length === 0) {
            <p class="empty">No hay reservas con estos filtros.</p>
          } @else {
            <div class="table-wrap">
              <table class="table">
                <thead><tr><th>Cuándo</th><th>Cliente</th><th>Servicio</th><th>Estado</th><th></th></tr></thead>
                <tbody>
                  @for (b of list.value().items; track b.id) {
                    <tr>
                      <td class="nowrap"><strong>{{ when(b.startAt) }}</strong><div class="small muted">hasta {{ time(b.endAt) }}</div></td>
                      <td>{{ b.customer.name }}<div class="small muted">{{ b.customer.phone ?? b.customer.email }}</div></td>
                      <td>{{ b.serviceName }}<div class="small muted">{{ b.resourceName }}</div></td>
                      <td><app-status-badge [status]="b.status" /></td>
                      <td class="nowrap">
                        @if (b.status === 'PENDING') { <button type="button" class="btn sm primary" (click)="quickConfirm(b)">Confirmar</button> }
                        <button type="button" class="btn sm" (click)="selected.set(b)">Ver</button>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            <div class="row between" style="margin-top: 12px">
              <span class="small muted">{{ list.value().total }} reserva(s) · página {{ page() + 1 }} de {{ pages() }}</span>
              <span class="row">
                <button type="button" class="btn sm" [disabled]="page() === 0" (click)="page.set(page() - 1)">‹ Anterior</button>
                <button type="button" class="btn sm" [disabled]="page() + 1 >= pages()" (click)="page.set(page() + 1)">Siguiente ›</button>
              </span>
            </div>
          }
        }
      </section>
    </div>

    @if (selected(); as b) {
      <app-booking-dialog [booking]="b" [timezone]="tz()" [slug]="slug()" (closed)="selected.set(null)" (changed)="list.reload()" />
    }
  `,
})
export class BookingsPage {
  private readonly auth = inject(AuthStore);
  private readonly api = inject(Api);
  private readonly toast = inject(ToastService);

  protected readonly tz = computed(() => this.auth.user()?.business.timezone ?? 'America/Argentina/Cordoba');
  protected readonly slug = computed(() => this.auth.user()?.business.slug ?? '');

  protected readonly statusOptions: { value: '' | BookingStatus; label: string }[] = [
    { value: '', label: 'Activas' },
    { value: 'PENDING', label: 'Pendientes' },
    { value: 'CONFIRMED', label: 'Confirmadas' },
    { value: 'CANCELLED', label: 'Canceladas' },
  ];
  protected readonly status = signal<'' | BookingStatus>('');
  protected readonly scope = signal<'upcoming' | 'all'>('upcoming');
  protected readonly search = signal('');
  protected readonly page = signal(0);
  protected readonly selected = signal<Booking | null>(null);

  protected readonly list = httpResource<BookingList>(() => {
    const params: Record<string, string | number> = { limit: PAGE_SIZE, offset: this.page() * PAGE_SIZE };
    if (this.status()) params['status'] = this.status();
    if (this.search()) params['search'] = this.search();
    if (this.scope() === 'upcoming') params['from'] = new Date().toISOString();
    return { url: '/api/admin/bookings', params };
  });
  protected readonly pages = computed(() => (this.list.hasValue() ? Math.max(1, Math.ceil(this.list.value().total / PAGE_SIZE)) : 1));

  private searchTimer: ReturnType<typeof setTimeout> | undefined;

  protected setStatus(v: '' | BookingStatus): void {
    this.status.set(v);
    this.page.set(0);
  }
  protected setScope(v: 'upcoming' | 'all'): void {
    this.scope.set(v);
    this.page.set(0);
  }
  protected onSearch(value: string): void {
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => {
      this.search.set(value.trim());
      this.page.set(0);
    }, 300);
  }

  protected async quickConfirm(b: Booking): Promise<void> {
    try {
      await this.api.confirmBooking(b.id);
      this.toast.success(`Turno de ${b.customer.name} confirmado.`);
      this.list.reload();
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
}
