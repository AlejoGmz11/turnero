import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, linkedSignal, signal, untracked } from '@angular/core';
import { FormField, FormRoot, form } from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import { Api } from '../../../../core/services/api.service';
import { ToastService } from '../../../../core/services/toast.service';
import type { Availability, Booking, Catalog } from '../../../../core/models/api.models';
import { isRetryable, isStaleSlot, toApiError } from '../../../../core/util/api-error';
import { bookingEvent, downloadIcs, googleCalendarUrl, icsFilename } from '../../../../core/util/calendar-links';
import { newIdempotencyKey } from '../../../../core/util/idempotency-key';
import { formatInstantLong, formatMoney, formatTime, todayIn } from '../../../../core/util/tz';
import { ThemeToggle } from '../../../../shared/components/theme-toggle';
import { DayStrip } from '../../components/day-strip';
import { SlotGrid } from '../../components/slot-grid';
import { customerSchema, emptyCustomer, toCustomerPayload } from '../../customer.schema';

interface MergedSlot {
  startAt: string;
  endAt: string;
  resourceIds: string[];
}

const ANY = 'any';

/**
 * Reserva rápida (sin cuenta): servicio → día → recurso → horario → datos.
 *
 * Puntos clave de concurrencia:
 *  - Cada intento de reserva viaja con una `Idempotency-Key`: si la red falla y el usuario reintenta,
 *    el servidor devuelve el mismo turno en lugar de duplicarlo.
 *  - Si otra persona se queda con el horario, la API responde 409 y acá se refrescan los horarios
 *    al instante (además de un refresco periódico mientras la pantalla está abierta).
 */
@Component({
  selector: 'app-booking-page',
  imports: [RouterLink, FormField, FormRoot, DayStrip, SlotGrid, ThemeToggle],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="container wide stack">
      <div class="row top">
        <a routerLink="/" class="logo"><i class="ball-logo"></i>Turnero</a>
        <span class="grow"></span>
        <a routerLink="/" class="small">← Todos los negocios</a>
        <app-theme-toggle />
      </div>

      @if (catalog.isLoading()) {
        <div class="skeleton" style="height: 90px"></div>
        <div class="skeleton" style="height: 320px"></div>
      } @else if (catalog.error()) {
        <div class="notice error" role="alert">No encontramos ese negocio. Revisá el link.</div>
      } @else if (catalog.hasValue()) {
        @let c = catalog.value();
        <header class="stack sm">
          <span class="eyebrow">Reservá tu turno</span>
          <h1>{{ c.business.name }}</h1>
          <p class="muted lead">
            Elegí servicio, día y horario.
            {{ c.business.autoConfirm ? 'Se confirma al instante.' : 'El negocio confirma tu reserva a la brevedad.' }}
          </p>
        </header>

        @if (confirmed(); as done) {
          <section class="done" aria-live="polite">
            <div class="slot-mouth" aria-hidden="true"></div>
            <div class="ticket flat-ticket printed">
              <div class="stamp" aria-hidden="true">{{ done.status === 'CONFIRMED' ? '¡Listo!' : 'Recibida' }}</div>
              <div class="k">{{ done.status === 'CONFIRMED' ? 'Turno confirmado' : 'Reserva recibida' }}</div>
              <div class="big">{{ done.serviceName }} · {{ done.resourceName }}</div>
              <div class="when">{{ when(done.startAt) }} – {{ time(done.endAt) }}</div>
              <div class="cut"></div>
              <div class="note">
                A nombre de <strong>{{ done.customer.name }}</strong>.
                {{ done.status === 'CONFIRMED' ? '' : 'Queda pendiente de confirmación del negocio.' }}
                Con este link podés ver, reprogramar o cancelar tu turno (hasta {{ c.business.cancelLimitHours }} h antes).
                Si dejaste email o teléfono, también te enviamos recordatorios.
              </div>
              <div class="linkbox">
                <input class="tinput mono" readonly [value]="manageUrl(done)" aria-label="Link para gestionar tu turno" (focus)="$any($event.target).select()" />
                <button type="button" class="tbtn dark" (click)="copyLink(done)">{{ copied() ? '¡Copiado!' : 'Copiar link' }}</button>
              </div>
              <div class="row wrap">
                <a class="tbtn dark" [routerLink]="['/manage', done.manageToken]">Ver mi turno</a>
                <button type="button" class="tbtn" (click)="addToCalendar(done, c.business.name)">Descargar .ics</button>
                <a class="tbtn" [href]="googleUrl(done, c.business.name)" target="_blank" rel="noopener">Google Calendar</a>
                <button type="button" class="tbtn ghost" (click)="startOver()">Reservar otro</button>
              </div>
            </div>
          </section>
        } @else {
          <div class="layout">
            <div class="steps stack">
              <!-- 1. Servicio -->
              <section class="card">
                <div class="step-title"><span class="n">1</span><h2>¿Qué querés reservar?</h2></div>
                <div class="choice-grid">
                  @for (s of c.services; track s.id) {
                    <button type="button" class="choice" [attr.aria-pressed]="serviceId() === s.id" (click)="pickService(s.id)">
                      <span class="t">{{ s.name }}</span>
                      <span class="small muted">{{ s.durationMinutes }} min · {{ money(s.priceCents) }}</span>
                    </button>
                  }
                </div>
              </section>

              @if (service(); as svc) {
                <!-- 2. Día -->
                <section class="card" animate.enter="rise">
                  <div class="step-title"><span class="n">2</span><h2>Elegí el día</h2></div>
                  <app-day-strip [start]="today()" [count]="c.business.maxAdvanceDays > 21 ? 21 : c.business.maxAdvanceDays" [selected]="date()" (pick)="pickDate($event)" />
                </section>

                <!-- 3. Recurso -->
                @if (serviceResources().length > 1) {
                  <section class="card" animate.enter="rise">
                    <div class="step-title"><span class="n">3</span><h2>{{ c.business.kind === 'futbol5' ? '¿Qué cancha?' : '¿Con quién?' }}</h2></div>
                    <div class="chips">
                      <button type="button" class="chip" [attr.aria-pressed]="resourceId() === ANY" (click)="pickResource(ANY)">
                        {{ c.business.kind === 'futbol5' ? 'Cualquiera' : 'Cualquier profesional' }}
                      </button>
                      @for (r of serviceResources(); track r.id) {
                        <button type="button" class="chip" [attr.aria-pressed]="resourceId() === r.id" (click)="pickResource(r.id)">{{ r.name }}</button>
                      }
                    </div>
                  </section>
                }

                <!-- 4. Horario -->
                <section class="card" animate.enter="rise">
                  <div class="step-title">
                    <span class="n">{{ serviceResources().length > 1 ? 4 : 3 }}</span>
                    <h2>Elegí el horario</h2>
                    @if (availability.isLoading() || availability.status() === 'reloading') { <span class="small muted" aria-live="polite">actualizando…</span> }
                  </div>
                  @if (availability.error()) {
                    <div class="notice error" role="alert">
                      No pudimos traer los horarios. <button type="button" class="btn sm" (click)="availability.reload()">Reintentar</button>
                    </div>
                  } @else {
                    <app-slot-grid
                      [slots]="visibleSlots()"
                      [timezone]="c.business.timezone"
                      [selected]="selectedStart()"
                      [loading]="availability.status() === 'loading'"
                      (pick)="selectedStart.set($event)"
                    />
                    @if (availability.hasValue() && visibleSlots().length === 0) {
                      <!-- Día lleno: lista de espera. Si alguien cancela, le avisamos a quien se anotó. -->
                      <div class="waitlist" animate.enter="rise">
                        @if (waitlisted() === date()) {
                          <p class="notice ok" role="status">¡Listo! Si se libera un horario ese día te avisamos por {{ wl().email ? 'email' : 'WhatsApp' }}.</p>
                        } @else {
                          <p><strong>¿No hay lugar?</strong> Anotate en la lista de espera y te avisamos apenas alguien cancele.</p>
                          <div class="wl-row">
                            <input class="input" placeholder="Tu nombre" autocomplete="name" [value]="wl().name" (input)="setWl('name', $any($event.target).value)" aria-label="Nombre" />
                            <input class="input" placeholder="Celular o email" [value]="wl().contact" (input)="setWl('contact', $any($event.target).value)" aria-label="Celular o email" />
                            <button type="button" class="btn primary" [disabled]="wlBusy()" (click)="joinWaitlist()">Avisame</button>
                          </div>
                        }
                      </div>
                    }
                  }
                </section>
              }
            </div>

            <!-- Ticket 3D: resumen + datos del cliente -->
            <aside class="side">
              <div class="ticket">
                <div class="k">Tu reserva</div>
                @if (service(); as svc) {
                  <div class="big">{{ selectedStart() ? chosenResourceName() + ' · ' + time(selectedStart()!) : 'Elegí tu horario' }}</div>
                  <div class="when">{{ selectedStart() ? when(selectedStart()!) : 'Todavía no elegiste día y hora' }}</div>
                  <div class="cut"></div>
                  <div class="line"><span>{{ svc.name }} · {{ svc.durationMinutes }} min</span><strong>{{ money(svc.priceCents) }}</strong></div>
                  @if (svc.depositCents > 0) {
                    <div class="line deposit"><span>Seña online para reservar</span><strong>{{ money(svc.depositCents) }}</strong></div>
                  }
                } @else {
                  <div class="big">Elegí un servicio</div>
                  <div class="when">Empezá por el paso 1</div>
                }

                @if (selectedStart()) {
                  <form [formRoot]="customerForm" class="tform" novalidate animate.enter="rise">
                    <div class="tfield">
                      <label for="c-name">Nombre y apellido</label>
                      <input id="c-name" class="tinput" autocomplete="name" [formField]="customerForm.name" />
                      @if (customerForm.name().touched() && customerForm.name().invalid()) {
                        <span class="terr">{{ customerForm.name().errors()[0].message }}</span>
                      }
                    </div>
                    <div class="tfield">
                      <label for="c-phone">Celular (WhatsApp)</label>
                      <input id="c-phone" class="tinput" type="tel" autocomplete="tel" placeholder="+54 9 351 555 0000" [formField]="customerForm.phone" />
                      @if (customerForm.phone().touched() && customerForm.phone().invalid()) {
                        <span class="terr">{{ customerForm.phone().errors()[0].message }}</span>
                      }
                    </div>
                    <div class="tfield">
                      <label for="c-email">Email</label>
                      <input id="c-email" class="tinput" type="email" autocomplete="email" [formField]="customerForm.email" />
                      @if (customerForm.email().touched() && customerForm.email().invalid()) {
                        <span class="terr">{{ customerForm.email().errors()[0].message }}</span>
                      }
                    </div>
                    <div class="tfield">
                      <label for="c-notes">Comentarios (opcional)</label>
                      <textarea id="c-notes" class="tinput" rows="2" [formField]="customerForm.notes"></textarea>
                    </div>
                    <p class="tsmall">Con tu email o celular te mandamos recordatorios 24 h y 2 h antes del turno.</p>
                    <button type="submit" class="tbtn dark block" [disabled]="customerForm().submitting()">
                      {{ customerForm().submitting() ? 'Reservando…' : (service()?.depositCents ?? 0) > 0 ? 'Reservar y pagar seña' : 'Confirmar reserva' }}
                    </button>
                  </form>
                } @else {
                  <p class="tsmall">Cuando elijas un horario, completás tus datos acá y confirmás.</p>
                }
              </div>
            </aside>
          </div>
        }
      }
    </main>
  `,
  styles: `
    .top { margin-bottom: 4px; }
    .logo { display: inline-flex; align-items: center; gap: 10px; font-family: var(--display); font-weight: 800; font-size: 1.7rem; text-transform: uppercase; color: var(--ink); text-decoration: none; }
    header h1 { font-size: clamp(2.8rem, 6vw, 4.6rem); }
    .lead { font-size: 1.1rem; }
    .layout { display: grid; grid-template-columns: minmax(0, 1.75fr) minmax(300px, 1fr); gap: 28px; align-items: start; }
    .side { position: sticky; top: 16px; perspective: 1400px; }
    .ticket { background: linear-gradient(160deg, #ffd60a, #ffc300); color: #000814; border-radius: 24px; padding: 26px; display: flex; flex-direction: column; gap: 12px; transform: rotateY(-7deg) rotateX(3deg); transform-origin: 70% 50%; box-shadow: 12px 16px 0 #7a5c00, 0 36px 70px rgb(0 0 0 / 60%); transition: transform 0.25s; }
    .ticket:focus-within, .ticket:hover { transform: rotateY(-2deg) rotateX(1deg); }
    .flat-ticket { transform: rotateY(-3deg) rotateX(2deg); max-width: 640px; margin: 8px auto 0; }
    .k { font-size: 0.78rem; font-weight: 700; letter-spacing: 0.14em; text-transform: uppercase; }
    .big { font-family: var(--display); font-weight: 800; font-size: 2.5rem; line-height: 0.98; text-transform: uppercase; }
    .when { font-weight: 500; font-size: 1.05rem; }
    .cut { border-top: 3px dashed #000814; margin: 2px 0; }
    .line { display: flex; justify-content: space-between; gap: 12px; font-weight: 500; }
    .note { font-size: 0.95rem; line-height: 1.5; }
    .line.deposit { font-size: 0.9rem; padding: 6px 10px; margin: 0 -10px; border-radius: 10px; background: rgb(0 8 20 / 8%); }
    .tform { display: flex; flex-direction: column; gap: 10px; margin-top: 6px; }
    .tfield { display: flex; flex-direction: column; gap: 4px; }
    .tfield label { font-size: 0.72rem; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; }
    .tinput { width: 100%; border: 3px solid #000814; border-radius: 12px; padding: 10px 13px; background: #fff; color: #000814; font: inherit; font-weight: 500; }
    .tinput:focus { outline: 3px solid #000814; outline-offset: 2px; }
    textarea.tinput { resize: vertical; }
    .terr { color: #7a1020; font-size: 0.85rem; font-weight: 600; }
    .tsmall { font-size: 0.85rem; font-weight: 500; }
    .tbtn { display: inline-flex; align-items: center; justify-content: center; border: 3px solid #000814; background: transparent; color: #000814; border-radius: 14px; padding: 11px 20px; font: inherit; font-weight: 700; cursor: pointer; text-decoration: none; transition: transform 0.1s, box-shadow 0.1s; }
    .tbtn.dark { background: #000814; color: #ffd60a; box-shadow: 0 6px 0 #4a3900; }
    .tbtn.dark:hover:not(:disabled) { transform: translateY(-2px); }
    .tbtn.dark:active:not(:disabled) { transform: translateY(4px); box-shadow: 0 1px 0 #4a3900; }
    .tbtn.block { width: 100%; padding: 15px; font-size: 1.15rem; }
    .tbtn:disabled { opacity: 0.6; cursor: not-allowed; }
    @media (max-width: 900px) { .layout { grid-template-columns: minmax(0, 1fr); } .side { position: static; order: -1; } .ticket { transform: none; } }
    /* Pantalla de éxito: el ticket "sale impreso" de una ranura y le cae un sello. */
    .done { position: relative; max-width: 640px; margin: 8px auto 0; }
    .slot-mouth { height: 14px; border-radius: 999px; background: #000814; box-shadow: inset 0 3px 6px rgb(0 0 0 / 80%), 0 1px 0 var(--line); margin: 0 -10px -7px; position: relative; z-index: 2; }
    .printed { position: relative; margin-top: 0; animation: print 0.9s cubic-bezier(0.22, 1, 0.36, 1) both; transform-origin: top center; }
    @keyframes print { from { clip-path: inset(0 0 100% 0); transform: translateY(-24px); } to { clip-path: inset(0 0 -40px 0); transform: rotateY(-3deg) rotateX(2deg); } }
    .stamp { position: absolute; top: 22px; right: 22px; border: 4px solid #000814; border-radius: 12px; padding: 4px 12px; font-family: var(--display); font-weight: 800; font-size: 1.5rem; text-transform: uppercase; transform: rotate(-12deg); opacity: 0.85; animation: stamp 0.45s 0.85s cubic-bezier(0.34, 1.56, 0.64, 1) both; }
    @keyframes stamp { from { transform: rotate(-12deg) scale(2.2); opacity: 0; } to { transform: rotate(-12deg) scale(1); opacity: 0.85; } }
    .linkbox { display: flex; gap: 8px; }
    .linkbox .tinput { flex: 1; min-width: 0; font-size: 0.85rem; }
    .mono { font-family: ui-monospace, 'Cascadia Code', Consolas, monospace; }
    .wrap { flex-wrap: wrap; gap: 10px; }
    .tbtn.ghost { border-color: transparent; text-decoration: underline; }
    .waitlist { margin-top: 14px; padding: 14px 16px; border: 1.5px dashed var(--accent); border-radius: 14px; display: flex; flex-direction: column; gap: 10px; }
    .wl-row { display: flex; gap: 8px; flex-wrap: wrap; }
    .wl-row .input { flex: 1 1 180px; min-width: 0; }
    @media (max-width: 560px) { .linkbox { flex-direction: column; } .stamp { font-size: 1.1rem; top: 14px; right: 14px; } }
    @media (prefers-reduced-motion: reduce) { .ticket, .tbtn { transition: none; } .printed, .stamp { animation: none; } }
  `,
})
export class BookingPage {
  readonly slug = input.required<string>();
  /** `?date=YYYY-MM-DD` (lo usan los avisos de lista de espera para abrir la reserva en ese día). */
  readonly dateParam = input<string | undefined>(undefined, { alias: 'date' });

  private readonly api = inject(Api);
  private readonly toast = inject(ToastService);

  protected readonly ANY = ANY;
  protected readonly catalog = httpResource<Catalog>(() => `/api/public/${this.slug()}`);

  // Si el negocio tiene un único servicio, ya viene elegido.
  protected readonly serviceId = linkedSignal<string | null>(() => {
    const services = this.catalog.hasValue() ? this.catalog.value().services : [];
    return services.length === 1 ? services[0]!.id : null;
  });
  protected readonly timezone = computed(() => (this.catalog.hasValue() ? this.catalog.value().business.timezone : 'America/Argentina/Cordoba'));
  protected readonly today = computed(() => todayIn(this.timezone()));
  protected readonly date = linkedSignal<string | null>(() => {
    if (!this.catalog.hasValue()) return null;
    const asked = this.dateParam();
    return asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) && asked >= this.today() ? asked : this.today();
  });
  protected readonly resourceId = signal<string>(ANY);
  protected readonly selectedStart = signal<string | null>(null);
  protected readonly confirmed = signal<Booking | null>(null);

  protected readonly service = computed(() => (this.catalog.hasValue() ? (this.catalog.value().services.find((s) => s.id === this.serviceId()) ?? null) : null));
  protected readonly serviceResources = computed(() => {
    const svc = this.service();
    return svc && this.catalog.hasValue() ? this.catalog.value().resources.filter((r) => svc.resourceIds.includes(r.id)) : [];
  });

  /** Lectura reactiva: sin servicio o fecha devuelve undefined y no se hace ninguna petición. */
  protected readonly availability = httpResource<Availability>(() => {
    const serviceId = this.serviceId();
    const date = this.date();
    return serviceId && date ? `/api/public/${this.slug()}/availability?serviceId=${serviceId}&date=${date}` : undefined;
  });

  /** Con "cualquiera" se unifican los horarios de todos los recursos; cada horario recuerda quién lo tiene libre. */
  protected readonly visibleSlots = computed<MergedSlot[]>(() => {
    if (!this.availability.hasValue()) return [];
    const wanted = this.resourceId();
    const merged = new Map<string, MergedSlot>();
    for (const r of this.availability.value().resources) {
      if (wanted !== ANY && r.id !== wanted) continue;
      for (const s of r.slots) {
        const entry = merged.get(s.startAt) ?? { ...s, resourceIds: [] };
        entry.resourceIds.push(r.id);
        merged.set(s.startAt, entry);
      }
    }
    return [...merged.values()].sort((a, b) => a.startAt.localeCompare(b.startAt));
  });

  protected readonly chosenResourceId = computed(() => {
    const start = this.selectedStart();
    if (!start) return null;
    const slot = this.visibleSlots().find((s) => s.startAt === start);
    return slot ? (this.resourceId() === ANY ? slot.resourceIds[0]! : this.resourceId()) : null;
  });
  protected readonly chosenResourceName = computed(() => {
    const id = this.chosenResourceId();
    return this.serviceResources().find((r) => r.id === id)?.name ?? '';
  });

  // ── Formulario (Signal Forms) ──────────────────────────────
  protected readonly customerModel = signal(emptyCustomer());
  protected readonly customerForm = form(this.customerModel, customerSchema, {
    submission: { action: async () => this.submit() },
  });

  /** Clave de idempotencia del intento en curso; se reutiliza SOLO si el intento anterior falló por red/5xx y los datos no cambiaron. */
  private pending: { key: string; fingerprint: string } | null = null;

  constructor() {
    // Refresco periódico: los horarios que ve el usuario nunca quedan viejos por mucho tiempo.
    effect((onCleanup) => {
      if (!this.serviceId() || !this.date()) return;
      const timer = setInterval(() => this.availability.reload(), 30_000);
      onCleanup(() => clearInterval(timer));
    });
    // Si al refrescar el horario elegido desapareció (lo tomó otra persona), se avisa y se limpia la selección.
    effect(() => {
      if (this.availability.status() !== 'resolved') return;
      const selected = untracked(this.selectedStart);
      if (selected && !this.visibleSlots().some((s) => s.startAt === selected)) {
        this.selectedStart.set(null);
        this.toast.info('El horario que habías elegido ya no está disponible. Elegí otro.');
      }
    });
  }

  protected pickService(id: string): void {
    this.serviceId.set(id);
    this.resourceId.set(ANY);
    this.selectedStart.set(null);
  }
  protected pickDate(d: string): void {
    this.date.set(d);
    this.selectedStart.set(null);
  }
  protected pickResource(id: string): void {
    this.resourceId.set(id);
    this.selectedStart.set(null);
  }

  protected startOver(): void {
    this.confirmed.set(null);
    this.selectedStart.set(null);
    this.customerModel.set(emptyCustomer());
    this.availability.reload();
  }

  private async submit(): Promise<{ kind: string; message: string } | undefined> {
    const serviceId = this.serviceId();
    const resourceId = this.chosenResourceId();
    const startAt = this.selectedStart();
    if (!serviceId || !resourceId || !startAt) return { kind: 'slot', message: 'Elegí un horario' };

    const body = { resourceId, serviceId, startAt, ...toCustomerPayload(this.customerModel()) };
    const fingerprint = JSON.stringify(body);
    // Misma clave solo para un reintento IDÉNTICO tras un fallo transitorio; datos nuevos → clave nueva.
    const key = this.pending?.fingerprint === fingerprint ? this.pending.key : newIdempotencyKey();
    this.pending = { key, fingerprint };

    try {
      const { booking } = await this.api.createPublicBooking(this.slug(), body, key);
      this.pending = null;
      // Con seña: el horario quedó retenido unos minutos; se sigue en el checkout de Mercado Pago.
      if (booking.payment.status === 'PENDING' && booking.payment.checkoutUrl) {
        location.assign(booking.payment.checkoutUrl);
        return undefined;
      }
      this.confirmed.set(booking);
      // Se limpia ANTES de recargar: el horario recién reservado deja de estar libre y no debe leerse como "me lo ganaron".
      this.selectedStart.set(null);
      this.availability.reload();
      return undefined;
    } catch (err) {
      const e = toApiError(err);
      if (!isRetryable(e)) this.pending = null;
      if (isStaleSlot(e)) {
        // 409: alguien reservó antes. Se limpia la selección y se refrescan los horarios al instante.
        this.selectedStart.set(null);
        this.availability.reload();
        this.toast.error(e.code === 'SLOT_TAKEN' ? 'Ese horario se acaba de ocupar. Te mostramos los que siguen libres.' : e.message);
        return undefined;
      }
      this.toast.error(e.message);
      return { kind: e.code, message: e.message };
    }
  }

  // ── Lista de espera ────────────────────────────────────────
  protected readonly wl = signal({ name: '', contact: '', email: false });
  protected readonly wlBusy = signal(false);
  protected readonly waitlisted = signal<string | null>(null);

  protected setWl(field: 'name' | 'contact', value: string): void {
    this.wl.update((w) => ({ ...w, [field]: value }));
  }

  protected async joinWaitlist(): Promise<void> {
    const { name, contact } = this.wl();
    const date = this.date();
    const serviceId = this.serviceId();
    if (!date || !serviceId) return;
    const isEmail = contact.includes('@');
    const customer = { name: name.trim(), ...(isEmail ? { email: contact.trim() } : { phone: contact.replace(/[\s\-().]/g, '') }) };
    this.wlBusy.set(true);
    try {
      await this.api.joinWaitlist(this.slug(), { serviceId, date, ...(this.resourceId() !== ANY ? { resourceId: this.resourceId() } : {}), customer });
      this.wl.update((w) => ({ ...w, email: isEmail }));
      this.waitlisted.set(date);
    } catch (err) {
      const e = toApiError(err);
      const detail = Array.isArray(e.details) ? (e.details as { message: string }[])[0]?.message : undefined;
      this.toast.error(detail ?? e.message);
    } finally {
      this.wlBusy.set(false);
    }
  }

  // ── Pantalla de éxito ──────────────────────────────────────
  protected readonly copied = signal(false);

  protected manageUrl(b: Booking): string {
    return `${location.origin}/manage/${b.manageToken}`;
  }

  protected addToCalendar(b: Booking, businessName: string): void {
    downloadIcs(bookingEvent(b, businessName), icsFilename(businessName));
  }

  protected googleUrl(b: Booking, businessName: string): string {
    return googleCalendarUrl(bookingEvent(b, businessName));
  }

  protected async copyLink(b: Booking): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.manageUrl(b));
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 2000);
    } catch {
      // Sin permiso de portapapeles (o fuera de HTTPS): el campo queda seleccionable a mano.
      this.toast.info('No pudimos copiar automáticamente: seleccioná el link y copialo.');
    }
  }

  protected money = formatMoney;
  protected when(iso: string): string {
    return formatInstantLong(iso, this.timezone());
  }
  protected time(iso: string): string {
    return formatTime(iso, this.timezone());
  }
}
