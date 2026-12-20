import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { AuthStore } from '../../../../core/auth/auth.store';
import type { AdminResource, AdminService, Booking, CalendarView } from '../../../../core/models/api.models';
import { addDaysISO, formatDateLong, formatMinutes, formatTime, isoWeekday, localDateOf, minutesOfDay, todayIn } from '../../../../core/util/tz';
import { BlockDialog } from '../../components/block-dialog';
import { BookingDialog } from '../../components/booking-dialog';
import { ManualBookingDialog } from '../../components/manual-booking-dialog';

/** Píxeles por minuto del calendario: 1 px/min → 60 px por hora. */
const PX_PER_MIN = 1;

interface PlacedItem {
  top: number;
  height: number;
}
interface PlacedBooking extends PlacedItem {
  booking: Booking;
}
interface PlacedBlock extends PlacedItem {
  id: string;
  reason: string | null;
}
interface Column {
  id: string;
  name: string;
  open: PlacedItem[];
  bookings: PlacedBooking[];
  blocks: PlacedBlock[];
}

@Component({
  selector: 'app-calendar-page',
  imports: [BookingDialog, ManualBookingDialog, BlockDialog],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="stack">
      <div class="row">
        <h1 class="grow">{{ dayLabel() }}</h1>
        <button type="button" class="btn" (click)="shift(-1)" aria-label="Día anterior">‹</button>
        <button type="button" class="btn" (click)="date.set(today())" [disabled]="date() === today()">Hoy</button>
        <button type="button" class="btn" (click)="shift(1)" aria-label="Día siguiente">›</button>
        <input class="input" style="width: auto" type="date" [value]="date()" (change)="onDate($any($event.target).value)" aria-label="Elegir fecha" />
        <button type="button" class="btn primary" (click)="newBooking.set(true)">+ Nueva reserva</button>
        <button type="button" class="btn" (click)="newBlock.set(true)">Bloquear horario</button>
      </div>

      @if (view.error()) {
        <div class="notice error" role="alert">No pudimos cargar el calendario. <button type="button" class="btn sm" (click)="view.reload()">Reintentar</button></div>
      } @else if (layout(); as l) {
        <p class="small muted">
          {{ l.total }} turno(s) · {{ l.pending }} pendiente(s) de confirmar.
          <span class="legend"><i class="sw confirmed"></i>confirmado <i class="sw pending"></i>pendiente <i class="sw blocked"></i>bloqueo <i class="sw closed"></i>cerrado</span>
        </p>
        @if (l.cols.length === 0) {
          <div class="empty card">No hay recursos activos. Cargalos en la sección "Recursos".</div>
        } @else {
          <div class="cal card flat">
            <div class="axis" [style.padding-top.px]="HEAD">
              @for (h of l.hours; track h.minute) {
                <span class="hour" [style.top.px]="HEAD + h.top">{{ h.label }}</span>
              }
            </div>
            <div class="cols">
              @for (col of l.cols; track col.id) {
                <div class="col">
                  <div class="col-head" [style.height.px]="HEAD">{{ col.name }}</div>
                  <div class="col-body" [style.height.px]="l.height" [style.--hour-px]="60 * PX + 'px'">
                    @for (o of col.open; track $index) { <div class="open" [style.top.px]="o.top" [style.height.px]="o.height"></div> }
                    @for (b of col.blocks; track b.id) {
                      <div class="block" [style.top.px]="b.top" [style.height.px]="b.height" [title]="b.reason ?? 'Bloqueado'">{{ b.reason ?? 'Bloqueado' }}</div>
                    }
                    @for (p of col.bookings; track p.booking.id) {
                      <button type="button" class="bk" [class.pending]="p.booking.status === 'PENDING'" [class.compact]="p.height < 48" [style.top.px]="p.top" [style.height.px]="p.height" (click)="selected.set(p.booking)">
                        <strong>{{ time(p.booking.startAt) }}–{{ time(p.booking.endAt) }}</strong>
                        <span>{{ p.booking.customer.name }}</span>
                        @if (p.height >= 52) { <span class="small">{{ p.booking.serviceName }}</span> }
                      </button>
                    }
                    @if (l.nowTop !== null) { <div class="now" [style.top.px]="l.nowTop"></div> }
                  </div>
                </div>
              }
            </div>
          </div>
        }
      } @else {
        <div class="skeleton" style="height: 420px"></div>
      }
    </div>

    @if (selected(); as b) {
      <app-booking-dialog [booking]="b" [timezone]="tz()" [slug]="slug()" (closed)="selected.set(null)" (changed)="view.reload()" />
    }
    @if (newBooking() && resources.hasValue() && services.hasValue()) {
      <app-manual-booking-dialog [services]="services.value().services" [resources]="resources.value().resources" [timezone]="tz()" [slug]="slug()" (closed)="newBooking.set(false)" (changed)="view.reload()" />
    }
    @if (newBlock() && resources.hasValue()) {
      <app-block-dialog [resources]="resources.value().resources" [timezone]="tz()" [presetDate]="date()" (closed)="newBlock.set(false)" (changed)="view.reload()" />
    }
  `,
  styles: `
    h1 { font-size: 2.2rem; }
    .cal { display: flex; padding: 0; overflow-x: auto; background: var(--surface); }
    .axis { position: relative; flex: none; width: 52px; border-right: 1px solid var(--line); background: var(--bg-2); }
    .hour { position: absolute; right: 6px; transform: translateY(-50%); font-size: 0.72rem; color: var(--muted); font-variant-numeric: tabular-nums; }
    .cols { display: flex; flex: 1; min-width: 0; }
    .col { flex: 1 1 0; min-width: 170px; border-right: 1px solid var(--line); }
    .col:last-child { border-right: 0; }
    .col-head { display: grid; place-items: center; font-family: var(--display); font-weight: 800; font-size: 1.35rem; text-transform: uppercase; border-bottom: 1px solid var(--line); background: var(--bg-2); position: sticky; top: 0; }
    .col-body { position: relative; background-color: #000b1a; background-image: repeating-linear-gradient(135deg, transparent 0 6px, rgb(255 255 255 / 3%) 6px 12px); }
    .open { position: absolute; left: 0; right: 0; background-color: var(--surface); background-image: repeating-linear-gradient(to bottom, var(--line) 0 1px, transparent 1px var(--hour-px)); }
    .bk { position: absolute; left: 4px; right: 4px; padding: 3px 8px; border-radius: 10px; border: 0; background: var(--accent); color: var(--accent-ink); text-align: left; cursor: pointer; overflow: hidden; display: flex; flex-direction: column; font-size: 0.82rem; font-weight: 500; line-height: 1.25; box-shadow: 0 3px 0 var(--accent-edge); transition: transform 0.1s; }
    .bk strong { font-weight: 700; }
    .bk span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .bk.compact { flex-direction: row; align-items: center; gap: 6px; white-space: nowrap; }
    .bk.compact strong { flex: none; }
    .bk.pending { background: var(--surface); color: var(--accent-2); box-shadow: inset 0 0 0 3px var(--accent-2); }
    .bk:hover { transform: translateY(-1px); }
    .block { position: absolute; left: 4px; right: 4px; border-radius: 10px; padding: 3px 8px; font-size: 0.8rem; font-weight: 500; color: var(--muted); background: repeating-linear-gradient(135deg, #0b2b52 0 8px, #12386a 8px 16px); overflow: hidden; }
    .now { position: absolute; left: 0; right: 0; height: 2px; background: var(--danger); box-shadow: 0 0 10px var(--danger); z-index: 2; pointer-events: none; }
    .legend { margin-left: 12px; display: inline-flex; gap: 6px; align-items: center; }
    .sw { display: inline-block; width: 12px; height: 12px; border-radius: 3px; margin-left: 8px; }
    .sw.confirmed { background: var(--accent); }
    .sw.pending { background: var(--surface); box-shadow: inset 0 0 0 2px var(--accent-2); }
    .sw.blocked { background: repeating-linear-gradient(135deg, #0b2b52 0 3px, #12386a 3px 6px); }
    .sw.closed { background: #000b1a; border: 1px solid var(--line); }
  `,
})
export class CalendarPage {
  private readonly auth = inject(AuthStore);

  protected readonly HEAD = 40;
  protected readonly PX = PX_PER_MIN;

  protected readonly tz = computed(() => this.auth.user()?.business.timezone ?? 'America/Argentina/Cordoba');
  protected readonly slug = computed(() => this.auth.user()?.business.slug ?? '');
  protected readonly today = computed(() => todayIn(this.tz()));
  protected readonly date = signal(todayIn(this.tz()));
  protected readonly dayLabel = computed(() => {
    const d = formatDateLong(this.date());
    return d.charAt(0).toUpperCase() + d.slice(1);
  });

  protected readonly view = httpResource<CalendarView>(() => `/api/admin/calendar?date=${this.date()}&days=1`);
  protected readonly resources = httpResource<{ resources: AdminResource[] }>(() => '/api/admin/resources');
  protected readonly services = httpResource<{ services: AdminService[] }>(() => '/api/admin/services');

  protected readonly selected = signal<Booking | null>(null);
  protected readonly newBooking = signal(false);
  protected readonly newBlock = signal(false);

  constructor() {
    // El calendario se mantiene fresco: otros clientes siguen reservando mientras el panel está abierto.
    effect((onCleanup) => {
      const timer = setInterval(() => this.view.reload(), 30_000);
      onCleanup(() => clearInterval(timer));
    });
  }

  protected readonly layout = computed(() => {
    if (!this.view.hasValue()) return null;
    const v = this.view.value();
    const tz = this.tz();
    const day = this.date();
    const weekday = isoWeekday(day);

    const active = v.resources.filter((r) => r.active);
    const dayBookings = v.bookings.filter((b) => b.status !== 'CANCELLED' && localDateOf(b.startAt, tz) === day);

    // Eje vertical: desde la primera apertura hasta el último cierre del día (más turnos fuera de horario, si hubiera).
    let from = Infinity;
    let to = -Infinity;
    for (const r of active) for (const w of r.windows.filter((x) => x.weekday === weekday)) (from = Math.min(from, w.startMinute)), (to = Math.max(to, w.endMinute));
    for (const b of dayBookings) {
      const s = minutesOfDay(b.startAt, tz);
      from = Math.min(from, s);
      to = Math.max(to, s + (Date.parse(b.endAt) - Date.parse(b.startAt)) / 60_000);
    }
    if (!Number.isFinite(from)) (from = 8 * 60), (to = 22 * 60);
    const axisStart = Math.floor(from / 60) * 60;
    const axisEnd = Math.min(1440, Math.ceil(to / 60) * 60);

    const place = (startMin: number, endMin: number): PlacedItem => ({
      top: (startMin - axisStart) * PX_PER_MIN,
      height: Math.max(18, (endMin - startMin) * PX_PER_MIN),
    });

    const cols: Column[] = active.map((r) => ({
      id: r.id,
      name: r.name,
      open: r.windows.filter((w) => w.weekday === weekday).map((w) => place(w.startMinute, w.endMinute)),
      bookings: dayBookings
        .filter((b) => b.resourceId === r.id)
        .map((b) => {
          const s = minutesOfDay(b.startAt, tz);
          return { booking: b, ...place(s, s + (Date.parse(b.endAt) - Date.parse(b.startAt)) / 60_000) };
        }),
      blocks: v.blocks
        .filter((b) => b.resourceId === r.id)
        .map((b) => {
          // Un bloqueo puede empezar antes o terminar después del día mostrado: se recorta a [0, 24h].
          const s = localDateOf(b.startAt, tz) === day ? minutesOfDay(b.startAt, tz) : 0;
          const endDay = localDateOf(new Date(Date.parse(b.endAt) - 1), tz);
          const e = endDay === day ? minutesOfDay(new Date(Date.parse(b.endAt) - 60_000).toISOString(), tz) + 1 : 1440;
          return { id: b.id, reason: b.reason, ...place(s, Math.max(e, s + 15)) };
        })
        .filter((b) => b.top + b.height > 0 && b.top < (axisEnd - axisStart) * PX_PER_MIN),
    }));

    const hours: { minute: number; top: number; label: string }[] = [];
    for (let m = axisStart; m <= axisEnd; m += 60) hours.push({ minute: m, top: (m - axisStart) * PX_PER_MIN, label: formatMinutes(m % 1440) });

    const nowMin = minutesOfDay(new Date().toISOString(), tz);
    const showNow = day === todayIn(tz) && nowMin >= axisStart && nowMin <= axisEnd;

    return {
      cols,
      hours,
      height: (axisEnd - axisStart) * PX_PER_MIN,
      nowTop: showNow ? (nowMin - axisStart) * PX_PER_MIN : null,
      total: dayBookings.length,
      pending: dayBookings.filter((b) => b.status === 'PENDING').length,
    };
  });

  protected shift(days: number): void {
    this.date.update((d) => addDaysISO(d, days));
  }
  protected onDate(value: string): void {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) this.date.set(value);
  }
  protected time(iso: string): string {
    return formatTime(iso, this.tz());
  }
}
