import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, linkedSignal, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../../../../core/services/api.service';
import { ToastService } from '../../../../core/services/toast.service';
import type { Availability, Booking, ManagedBooking } from '../../../../core/models/api.models';
import { isStaleSlot, toApiError } from '../../../../core/util/api-error';
import { bookingEvent, downloadIcs, googleCalendarUrl, icsFilename } from '../../../../core/util/calendar-links';
import { formatInstantLong, formatMoney, formatTime, localDateOf, todayIn } from '../../../../core/util/tz';
import { StatusBadge } from '../../../../shared/components/status-badge';
import { ThemeToggle } from '../../../../shared/components/theme-toggle';
import { DayStrip } from '../../components/day-strip';
import { SlotGrid } from '../../components/slot-grid';

/** Autogestión por link: el cliente ve su turno y puede reprogramarlo o cancelarlo sin crear cuenta. */
@Component({
  selector: 'app-manage-page',
  imports: [RouterLink, StatusBadge, DayStrip, SlotGrid, ThemeToggle],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="container stack">
      <div class="row">
        <a routerLink="/" class="logo"><i class="ball-logo"></i>Turnero</a>
        <span class="grow"></span>
        <app-theme-toggle />
      </div>
      @if (managed.isLoading()) {
        <div class="skeleton" style="height: 180px"></div>
      } @else if (managed.error()) {
        <div class="notice error" role="alert">No encontramos ese turno. Revisá que el link esté completo.</div>
        <a routerLink="/" class="small">Ir al inicio</a>
      } @else if (managed.hasValue()) {
        @let b = managed.value().booking;
        @let biz = managed.value().business;
        <header class="stack sm">
          <h1>Tu turno en {{ biz.name }}</h1>
        </header>

        <section class="card stack hero-card">
          <div class="row between">
            <strong class="svc">{{ b.serviceName }} · {{ b.resourceName }}</strong>
            <app-status-badge [status]="b.status" />
          </div>
          <div class="when">{{ when(b.startAt) }} – {{ time(b.endAt) }}</div>
          <div class="small muted">A nombre de {{ b.customer.name }}</div>
          @if (b.status !== 'CANCELLED') {
            <div class="row cal">
              <button type="button" class="btn sm" (click)="addToCalendar(b, biz.name)">Agregar al calendario (.ics)</button>
              <a class="btn sm" [href]="googleUrl(b, biz.name)" target="_blank" rel="noopener">Google Calendar</a>
            </div>
          }

          @if (b.payment.status === 'PENDING' && b.status === 'PENDING') {
            <div class="notice warn pay" role="status">
              @if (pago() === '1') {
                <strong>Estamos esperando la confirmación del pago…</strong> Apenas Mercado Pago nos avise, el turno queda confirmado (se actualiza solo).
              } @else {
                <strong>Falta pagar la seña de {{ money(b.payment.depositCents) }}</strong> para confirmar el turno.
                Te lo guardamos hasta las {{ time(b.payment.dueAt!) }}; después se libera.
              }
              <div><button type="button" class="btn primary" [disabled]="busy()" (click)="pay()">Pagar seña con Mercado Pago</button></div>
            </div>
          } @else if (b.status === 'PENDING') {
            <div class="notice warn">Pendiente de confirmación del negocio.</div>
          }
          @if (b.payment.status === 'PAID') {
            <div class="notice ok">Seña de {{ money(b.payment.depositCents) }} pagada. ¡Turno confirmado!</div>
          }
          @if (b.payment.status === 'EXPIRED' && b.status === 'CANCELLED') {
            <div class="notice error">No se pagó la seña a tiempo y el turno se liberó.</div>
          }
          @if (b.status === 'CANCELLED') {
            <div class="notice info">Este turno fue cancelado. El horario quedó libre.</div>
            <div><a class="btn primary" [routerLink]="['/b', biz.slug]">Reservar otro turno</a></div>
          } @else if (!editable()) {
            <div class="notice info">
              Ya no se puede modificar online (el límite es {{ biz.cancelLimitHours }} h antes). Comunicate con {{ biz.name }}.
            </div>
          } @else {
            @if (!rescheduling()) {
              <div class="row">
                <button type="button" class="btn" (click)="rescheduling.set(true)">Cambiar horario</button>
                @if (!confirmingCancel()) {
                  <button type="button" class="btn danger" (click)="confirmingCancel.set(true)">Cancelar turno</button>
                } @else {
                  <span class="small">¿Seguro que querés cancelarlo?</span>
                  <button type="button" class="btn danger" [disabled]="busy()" (click)="cancel()">Sí, cancelar</button>
                  <button type="button" class="btn ghost" (click)="confirmingCancel.set(false)">No</button>
                }
              </div>
            }
          }
        </section>

        @if (rescheduling() && editable()) {
          <section class="card stack">
            <h2>Elegí el nuevo horario</h2>
            <app-day-strip [start]="today()" [count]="21" [selected]="date()" (pick)="date.set($event); selectedStart.set(null)" />
            @if (availability.error()) {
              <div class="notice error" role="alert">No pudimos traer los horarios.</div>
            } @else {
              <app-slot-grid [slots]="slots()" [timezone]="biz.timezone" [selected]="selectedStart()" [loading]="availability.status() === 'loading'" (pick)="selectedStart.set($event)" />
            }
            <div class="row">
              <button type="button" class="btn primary" [disabled]="!selectedStart() || busy()" (click)="reschedule()">Confirmar cambio</button>
              <button type="button" class="btn ghost" (click)="rescheduling.set(false)">Volver</button>
            </div>
          </section>
        }
      }
    </main>
  `,
  styles: `
    .logo { display: inline-flex; align-items: center; gap: 10px; font-family: var(--display); font-weight: 800; font-size: 1.7rem; text-transform: uppercase; color: var(--ink); text-decoration: none; }
    h1 { font-size: clamp(2.4rem, 6vw, 3.6rem); }
    .hero-card { border: 2px solid var(--accent); box-shadow: 0 8px 0 var(--accent-edge), 0 30px 60px rgb(0 0 0 / 45%); }
    .svc { font-family: var(--display); font-size: 1.9rem; font-weight: 800; text-transform: uppercase; line-height: 1; }
    .when { font-size: 1.15rem; font-weight: 500; }
  `,
})
export class ManagePage {
  readonly token = input.required<string>();
  /** `?pago=1`: volvió de Mercado Pago; mientras el webhook no llegue, se refresca solo. */
  readonly pago = input<string | undefined>();

  private readonly api = inject(Api);
  private readonly toast = inject(ToastService);

  protected readonly managed = httpResource<ManagedBooking>(() => `/api/public/manage/${this.token()}`);

  constructor() {
    // Volvió del checkout con la seña todavía pendiente: se consulta cada 3 s durante un minuto.
    effect((onCleanup) => {
      if (this.pago() !== '1') return;
      let tries = 0;
      const timer = setInterval(() => {
        const v = this.managed.hasValue() ? this.managed.value().booking : null;
        if (++tries > 20 || (v && v.payment.status !== 'PENDING')) return clearInterval(timer);
        this.managed.reload();
      }, 3000);
      onCleanup(() => clearInterval(timer));
    });
  }

  protected readonly rescheduling = signal(false);
  protected readonly confirmingCancel = signal(false);
  protected readonly busy = signal(false);
  protected readonly selectedStart = signal<string | null>(null);

  private readonly timezone = computed(() => (this.managed.hasValue() ? this.managed.value().business.timezone : 'America/Argentina/Cordoba'));
  protected readonly today = computed(() => todayIn(this.timezone()));
  /** Arranca en el día del turno actual (o en hoy si ya pasó); el cliente puede elegir otro. */
  protected readonly date = linkedSignal<string | null>(() => {
    if (!this.managed.hasValue()) return null;
    const current = localDateOf(this.managed.value().booking.startAt, this.timezone());
    return current < this.today() ? this.today() : current;
  });

  /** Pre-chequeo de la política de cancelación (la API la aplica igual; esto solo evita ofrecer botones inútiles). */
  protected readonly editable = computed(() => {
    if (!this.managed.hasValue()) return false;
    const { booking, business } = this.managed.value();
    if (booking.status === 'CANCELLED') return false;
    return new Date(booking.startAt).getTime() - Date.now() >= business.cancelLimitHours * 3_600_000;
  });

  private readonly managedSlug = computed(() => (this.managed.hasValue() ? this.managed.value().business.slug : ''));
  protected readonly availability = httpResource<Availability>(() => {
    const date = this.date();
    if (!this.managed.hasValue() || !this.rescheduling() || !date) return undefined;
    const b = this.managed.value().booking;
    return `/api/public/${this.managedSlug()}/availability?serviceId=${b.serviceId}&date=${date}&resourceId=${b.resourceId}`;
  });
  protected readonly slots = computed(() => (this.availability.hasValue() ? (this.availability.value().resources[0]?.slots ?? []) : []));

  protected async cancel(): Promise<void> {
    this.busy.set(true);
    try {
      await this.api.cancelByToken(this.token());
      this.toast.success('Turno cancelado.');
      this.confirmingCancel.set(false);
      this.managed.reload();
    } catch (err) {
      this.toast.error(toApiError(err).message);
    } finally {
      this.busy.set(false);
    }
  }

  protected async reschedule(): Promise<void> {
    const startAt = this.selectedStart();
    if (!startAt) return;
    this.busy.set(true);
    try {
      await this.api.rescheduleByToken(this.token(), startAt);
      this.toast.success('Listo, cambiamos tu turno.');
      this.rescheduling.set(false);
      this.selectedStart.set(null);
      this.managed.reload();
    } catch (err) {
      const e = toApiError(err);
      this.toast.error(isStaleSlot(e) ? 'Ese horario se acaba de ocupar. Elegí otro.' : e.message);
      if (isStaleSlot(e)) {
        this.selectedStart.set(null);
        this.availability.reload();
      }
    } finally {
      this.busy.set(false);
    }
  }

  protected addToCalendar(b: Booking, businessName: string): void {
    downloadIcs(bookingEvent(b, businessName), icsFilename(businessName));
  }
  protected googleUrl(b: Booking, businessName: string): string {
    return googleCalendarUrl(bookingEvent(b, businessName));
  }

  protected readonly money = formatMoney;

  protected async pay(): Promise<void> {
    this.busy.set(true);
    try {
      location.assign((await this.api.payByToken(this.token())).checkoutUrl);
    } catch (err) {
      this.toast.error(toApiError(err).message);
      this.managed.reload();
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
