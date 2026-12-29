import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { AuthStore } from '../../../../core/auth/auth.store';
import type { Metrics } from '../../../../core/models/api.models';
import { addDaysISO, formatMoney, todayIn } from '../../../../core/util/tz';

type RangeKey = 'past7' | 'past30' | 'past90' | 'next7' | 'next30';
const RANGES: { key: RangeKey; label: string; offset: (days: number) => number; days: number }[] = [
  { key: 'past7', label: 'Últimos 7 días', offset: (d) => -d + 1, days: 7 },
  { key: 'past30', label: 'Últimos 30', offset: (d) => -d + 1, days: 30 },
  { key: 'past90', label: 'Últimos 90', offset: (d) => -d + 1, days: 90 },
  { key: 'next7', label: 'Próximos 7', offset: () => 0, days: 7 },
  { key: 'next30', label: 'Próximos 30', offset: () => 0, days: 30 },
];

const WEEKDAYS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const WEEKDAYS_LONG = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábados', 'domingos'];
const pct = (x: number) => `${Math.round(x * 100)} %`;

interface Tip {
  x: number;
  y: number;
  title: string;
  lines: string[];
}

/**
 * Métricas del negocio. Todos los gráficos miden UNA cosa con UN tono (el amarillo de la marca),
 * así que no hay paleta categórica: la intensidad dice cuánto. Cada marca tiene tooltip y el
 * gráfico diario tiene una vista de tabla equivalente.
 */
@Component({
  selector: 'app-metrics-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="stack">
      <div class="row filters">
        <h1 class="grow">Métricas</h1>
        <div class="seg" role="group" aria-label="Período">
          @for (r of RANGES; track r.key) {
            <button type="button" [attr.aria-pressed]="range() === r.key" (click)="range.set(r.key)">{{ r.label }}</button>
          }
        </div>
      </div>

      @if (data.error()) {
        <div class="notice error" role="alert">No pudimos cargar las métricas. <button type="button" class="btn sm" (click)="data.reload()">Reintentar</button></div>
      } @else if (data.hasValue()) {
        @let m = data.value();
        <!-- KPIs -->
        <div class="kpis" [class.stale]="data.isLoading()">
          <div class="kpi hero">
            <span class="k">Ocupación</span>
            <strong class="v">{{ pct(m.totals.occupancy) }}</strong>
            <div class="meter" role="img" [attr.aria-label]="'Ocupación ' + pct(m.totals.occupancy)"><i [style.width.%]="m.totals.occupancy * 100"></i></div>
            <span class="s">de las horas abiertas, sin contar bloqueos</span>
          </div>
          <div class="kpi"><span class="k">Turnos</span><strong class="v">{{ m.totals.bookings }}</strong><span class="s">{{ m.totals.confirmed }} confirmados · {{ m.totals.pending }} pendientes</span></div>
          <div class="kpi"><span class="k">Ingresos</span><strong class="v">{{ money(m.totals.revenueCents) }}</strong><span class="s">confirmados · {{ money(m.totals.pendingRevenueCents) }} por confirmar</span></div>
          <div class="kpi"><span class="k">Cancelación</span><strong class="v">{{ pct(m.totals.cancelRate) }}</strong><span class="s">{{ m.totals.cancelled }} cancelados</span></div>
          <div class="kpi"><span class="k">Reserva online</span><strong class="v">{{ pct(m.totals.onlineShare) }}</strong><span class="s">el resto, cargados por vos</span></div>
        </div>

        <!-- Turnos por día -->
        <section class="card chart-card">
          <div class="row head">
            <h2 class="grow">Turnos por día</h2>
            <button type="button" class="btn sm" (click)="showTable.set(!showTable())">{{ showTable() ? 'Ver gráfico' : 'Ver tabla' }}</button>
          </div>
          @if (showTable()) {
            <div class="table-wrap">
              <table class="table">
                <thead><tr><th>Día</th><th>Turnos</th><th>Cancelados</th><th>Ocupación</th><th>Ingresos</th></tr></thead>
                <tbody>
                  @for (d of m.daily; track d.date) {
                    <tr><td>{{ dayLabel(d.date) }}</td><td>{{ d.bookings }}</td><td>{{ d.cancelled }}</td><td>{{ pct(d.occupancy) }}</td><td>{{ money(d.revenueCents) }}</td></tr>
                  }
                </tbody>
              </table>
            </div>
          } @else {
            @let b = bars();
            <div class="plot" (mouseleave)="tip.set(null)">
              <svg [attr.viewBox]="'0 0 ' + b.w + ' ' + b.h" preserveAspectRatio="none" role="img" [attr.aria-label]="'Turnos por día, máximo ' + b.max">
                @for (g of b.grid; track g.v) {
                  <line class="grid" [attr.x1]="0" [attr.x2]="b.w" [attr.y1]="g.y" [attr.y2]="g.y" />
                }
                @for (bar of b.bars; track bar.date) {
                  <!-- Barra visible fina + zona de hover del alto completo de la columna -->
                  <path class="bar" [class.today]="bar.isToday" [attr.d]="bar.path" />
                  <rect class="hit" [attr.x]="bar.slotX" y="0" [attr.width]="bar.slotW" [attr.height]="b.h" (mouseenter)="showBarTip($event, bar.date)" (focus)="showBarTip($event, bar.date)" tabindex="0" [attr.aria-label]="dayLabel(bar.date) + ': ' + bar.value + ' turnos'" />
                }
              </svg>
              <div class="yaxis">@for (g of b.grid; track g.v) { <span [style.bottom.%]="(g.v / b.top) * 100">{{ g.v }}</span> }</div>
            </div>
            <div class="xaxis">
              @for (l of b.labels; track l.date) { <span [style.left.%]="l.left">{{ l.text }}</span> }
            </div>
          }
        </section>

        <div class="two">
          <!-- Ocupación por recurso -->
          <section class="card chart-card">
            <h2>Ocupación por {{ resourceNoun() }}</h2>
            @if (m.byResource.length === 0) {
              <p class="muted">No hay recursos activos.</p>
            } @else {
              <ul class="hbars">
                @for (r of m.byResource; track r.id) {
                  <li (mouseenter)="showResTip($event, r)" (mouseleave)="tip.set(null)">
                    <span class="name">{{ r.name }}</span>
                    <span class="track"><i [style.width.%]="r.occupancy * 100"></i></span>
                    <span class="val">{{ pct(r.occupancy) }}</span>
                  </li>
                }
              </ul>
            }
          </section>

          <!-- Heatmap -->
          <section class="card chart-card">
            <h2>¿Cuándo se reserva?</h2>
            @let h = heat();
            @if (h.max === 0) {
              <p class="muted">Todavía no hay turnos en este período.</p>
            } @else {
              <p class="small muted">
                Lo más pedido: <strong>{{ weekdayLong(m.busiest!.weekday) }} a las {{ m.busiest!.hour }} h</strong> ({{ m.busiest!.count }} turnos).
              </p>
              <div class="heat" [style.grid-template-columns]="'34px repeat(' + h.hours.length + ', minmax(14px, 1fr))'" (mouseleave)="tip.set(null)">
                <span></span>
                @for (hr of h.hours; track hr) { <span class="hh">{{ hr % 3 === 0 ? hr : '' }}</span> }
                @for (row of h.rows; track row.weekday) {
                  <span class="wd">{{ WEEKDAYS[row.weekday - 1] }}</span>
                  @for (c of row.cells; track c.hour) {
                    <span
                      class="cell"
                      [style.--k]="c.count / h.max"
                      [class.zero]="c.count === 0"
                      tabindex="0"
                      [attr.aria-label]="weekdayLong(row.weekday) + ' ' + c.hour + ' h: ' + c.count + ' turnos'"
                      (mouseenter)="showHeatTip($event, row.weekday, c.hour, c.count)"
                      (focus)="showHeatTip($event, row.weekday, c.hour, c.count)"
                    ></span>
                  }
                }
              </div>
              <div class="legend-ramp"><span>menos</span><i></i><span>más ({{ h.max }})</span></div>
            }
          </section>
        </div>
      } @else {
        <div class="kpis">@for (i of [1, 2, 3, 4, 5]; track i) { <div class="skeleton" style="height: 120px"></div> }</div>
        <div class="skeleton" style="height: 300px"></div>
      }
    </div>

    @if (tip(); as t) {
      <div class="tooltip" role="status" [style.left.px]="t.x" [style.top.px]="t.y">
        <strong>{{ t.title }}</strong>
        @for (l of t.lines; track $index) { <span>{{ l }}</span> }
      </div>
    }
  `,
  styles: `
    h1 { font-size: 2.2rem; }
    .seg { display: inline-flex; flex-wrap: wrap; border: 1.5px solid var(--line); border-radius: 12px; overflow: hidden; }
    .seg button { background: transparent; border: 0; color: var(--muted); font: inherit; font-weight: 600; padding: 8px 12px; cursor: pointer; }
    .seg button[aria-pressed='true'] { background: var(--accent); color: var(--accent-ink); }
    .kpis { display: grid; grid-template-columns: 1.4fr repeat(4, 1fr); gap: 14px; transition: opacity 0.2s; }
    .kpis.stale { opacity: 0.6; }
    .kpi { background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); padding: 16px 18px; display: flex; flex-direction: column; gap: 4px; box-shadow: var(--shadow); }
    .kpi .k { font-size: 0.74rem; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; color: var(--muted); }
    .kpi .v { font-family: var(--display); font-weight: 800; font-size: 2.3rem; line-height: 1; font-variant-numeric: tabular-nums; }
    .kpi .s { font-size: 0.82rem; color: var(--muted); }
    .kpi.hero { border: 2px solid var(--accent); }
    .kpi.hero .v { font-size: 3.2rem; color: var(--accent-display); }
    .meter { height: 10px; border-radius: 999px; background: var(--bg-2); overflow: hidden; margin: 4px 0; }
    .meter i { display: block; height: 100%; background: var(--accent); border-radius: 999px; transition: width 0.5s cubic-bezier(0.22, 1, 0.36, 1); }
    .chart-card { display: flex; flex-direction: column; gap: 12px; }
    .head { align-items: center; }
    .plot { position: relative; height: 220px; padding-left: 30px; }
    .plot svg { width: 100%; height: 100%; display: block; overflow: visible; }
    .grid { stroke: var(--line); stroke-width: 1; vector-effect: non-scaling-stroke; }
    .bar { fill: var(--accent); }
    .bar.today { fill: var(--accent-2); }
    .hit { fill: transparent; cursor: default; outline: none; }
    .hit:hover + .bar, .hit:focus { fill: rgb(255 195 0 / 8%); }
    .yaxis { position: absolute; left: 0; top: 0; bottom: 0; width: 26px; }
    .yaxis span { position: absolute; right: 0; transform: translateY(50%); font-size: 0.72rem; color: var(--muted); font-variant-numeric: tabular-nums; }
    .xaxis { position: relative; height: 18px; margin-left: 30px; }
    .xaxis span { position: absolute; transform: translateX(-50%); font-size: 0.72rem; color: var(--muted); white-space: nowrap; }
    .two { display: grid; grid-template-columns: 1fr 1.3fr; gap: 14px; align-items: start; }
    .hbars { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 12px; }
    .hbars li { display: grid; grid-template-columns: minmax(70px, 120px) 1fr 52px; gap: 10px; align-items: center; }
    .hbars .name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .hbars .track { height: 14px; background: var(--bg-2); border-radius: 4px; overflow: hidden; }
    .hbars .track i { display: block; height: 100%; background: var(--accent); border-radius: 0 4px 4px 0; transition: width 0.5s cubic-bezier(0.22, 1, 0.36, 1); }
    .hbars .val { text-align: right; font-variant-numeric: tabular-nums; font-weight: 600; }
    .heat { display: grid; gap: 3px; align-items: center; }
    .heat .hh { font-size: 0.68rem; color: var(--muted); text-align: left; }
    .heat .wd { font-size: 0.74rem; color: var(--muted); font-weight: 600; }
    .cell { aspect-ratio: 1; border-radius: 4px; background: color-mix(in oklab, var(--accent) calc(18% + var(--k) * 82%), var(--surface)); outline-offset: 1px; }
    .cell.zero { background: var(--bg-2); }
    .cell:hover, .cell:focus { outline: 2px solid var(--ink); }
    .legend-ramp { display: flex; align-items: center; gap: 8px; font-size: 0.74rem; color: var(--muted); }
    .legend-ramp i { width: 120px; height: 10px; border-radius: 4px; background: linear-gradient(90deg, color-mix(in oklab, var(--accent) 18%, var(--surface)), var(--accent)); }
    .tooltip { position: fixed; z-index: 50; pointer-events: none; transform: translate(-50%, calc(-100% - 12px)); background: var(--surface-2); color: var(--ink); border: 1px solid var(--line); border-radius: 10px; padding: 8px 11px; display: flex; flex-direction: column; gap: 2px; font-size: 0.82rem; box-shadow: 0 12px 30px var(--drop); white-space: nowrap; }
    .tooltip strong { font-size: 0.86rem; }
    @media (max-width: 1000px) { .kpis { grid-template-columns: repeat(2, 1fr); } .kpi.hero { grid-column: 1 / -1; } .two { grid-template-columns: 1fr; } }
    @media (max-width: 760px) { h1 { flex-basis: 100%; font-size: 1.7rem; } .seg { width: 100%; } .seg button { flex: 1; padding: 8px 6px; font-size: 0.85rem; } }
    @media (prefers-reduced-motion: reduce) { .meter i, .hbars .track i, .kpis { transition: none; } }
  `,
})
export class MetricsPage {
  private readonly auth = inject(AuthStore);

  protected readonly RANGES = RANGES;
  protected readonly WEEKDAYS = WEEKDAYS;
  protected readonly pct = pct;
  protected readonly money = formatMoney;

  protected readonly range = signal<RangeKey>('past30');
  protected readonly showTable = signal(false);
  protected readonly tip = signal<Tip | null>(null);

  private readonly tz = computed(() => this.auth.user()?.business.timezone ?? 'America/Argentina/Cordoba');
  protected readonly today = computed(() => todayIn(this.tz()));
  protected readonly resourceNoun = computed(() => (this.auth.user()?.business.kind === 'futbol5' ? 'cancha' : 'profesional'));

  protected readonly data = httpResource<Metrics>(() => {
    const r = RANGES.find((x) => x.key === this.range())!;
    return `/api/admin/metrics?from=${addDaysISO(this.today(), r.offset(r.days))}&days=${r.days}`;
  });

  /** Barras verticales en un viewBox fijo; el SVG se estira al ancho y las etiquetas van en HTML para no deformarse. */
  protected readonly bars = computed(() => {
    const daily = this.data.hasValue() ? this.data.value().daily : [];
    const w = 1000;
    const h = 220;
    const max = Math.max(0, ...daily.map((d) => d.bookings));
    const top = niceTop(max);
    const slotW = daily.length ? w / daily.length : w;
    const gap = Math.max(2, slotW * 0.28); // separación entre barras: el fondo se ve entre ellas
    const barW = Math.max(1, slotW - gap);
    const r = Math.min(4, barW / 2);
    const bars = daily.map((d, i) => {
      const x = i * slotW + gap / 2;
      const bh = top ? (d.bookings / top) * h : 0;
      const y = h - bh;
      // Extremo de datos redondeado (4 px) arriba, base recta apoyada en el eje.
      const path = bh <= 0 ? '' : bh < r ? `M${x},${h}h${barW}v${-bh}h${-barW}Z` : `M${x},${h}V${y + r}Q${x},${y} ${x + r},${y}H${x + barW - r}Q${x + barW},${y} ${x + barW},${y + r}V${h}Z`;
      return { date: d.date, value: d.bookings, path, slotX: i * slotW, slotW, isToday: d.date === this.today() };
    });
    const step = top <= 5 ? 1 : top / 4;
    const grid = Array.from({ length: Math.floor(top / step) + 1 }, (_, i) => ({ v: Math.round(i * step), y: h - ((i * step) / (top || 1)) * h }));
    const every = Math.ceil(daily.length / 8);
    const labels = daily
      .map((d, i) => ({ date: d.date, left: ((i + 0.5) / daily.length) * 100, text: shortDate(d.date), show: i % every === 0 }))
      .filter((l) => l.show);
    return { w, h, max, top: top || 1, bars, grid, labels };
  });

  /** Grilla semana × hora, recortada a las horas que tuvieron movimiento (con un margen de una hora). */
  protected readonly heat = computed(() => {
    const cells = this.data.hasValue() ? this.data.value().heatmap : [];
    const max = Math.max(0, ...cells.map((c) => c.count));
    const hoursUsed = cells.map((c) => c.hour);
    const from = hoursUsed.length ? Math.max(0, Math.min(...hoursUsed) - 1) : 8;
    const to = hoursUsed.length ? Math.min(23, Math.max(...hoursUsed) + 1) : 22;
    const hours = Array.from({ length: to - from + 1 }, (_, i) => from + i);
    const count = new Map(cells.map((c) => [`${c.weekday}|${c.hour}`, c.count]));
    const rows = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, cells: hours.map((hour) => ({ hour, count: count.get(`${weekday}|${hour}`) ?? 0 })) }));
    return { max, hours, rows };
  });

  protected dayLabel(date: string): string {
    return new Intl.DateTimeFormat('es-AR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`));
  }
  protected weekdayLong(wd: number): string {
    return WEEKDAYS_LONG[wd - 1]!;
  }

  private place(ev: Event): { x: number; y: number } {
    const r = (ev.target as Element).getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top };
  }
  protected showBarTip(ev: Event, date: string): void {
    const d = this.data.value()?.daily.find((x) => x.date === date);
    if (!d) return;
    const { x } = this.place(ev);
    const plot = (ev.target as Element).closest('.plot')!.getBoundingClientRect();
    this.tip.set({ x, y: plot.top + 8, title: this.dayLabel(date), lines: [`${d.bookings} turnos · ${pct(d.occupancy)} ocupado`, `${d.cancelled} cancelados · ${formatMoney(d.revenueCents)}`] });
  }
  protected showResTip(ev: Event, r: Metrics['byResource'][number]): void {
    this.tip.set({ ...this.place(ev), title: r.name, lines: [`${r.bookings} turnos`, `${Math.round(r.bookedMinutes / 60)} h reservadas de ${Math.round(r.openMinutes / 60)} h abiertas`] });
  }
  protected showHeatTip(ev: Event, weekday: number, hour: number, n: number): void {
    this.tip.set({ ...this.place(ev), title: `${WEEKDAYS_LONG[weekday - 1]} · ${hour}:00`, lines: [`${n} turno${n === 1 ? '' : 's'}`] });
  }
}

/** Tope "lindo" para el eje: 1, 2, 5 o 10 × potencia de 10, apenas por encima del máximo. */
function niceTop(max: number): number {
  if (max <= 0) return 0;
  if (max <= 5) return max;
  const p = 10 ** Math.floor(Math.log10(max));
  return ([1, 2, 2.5, 5, 10].map((m) => m * p).find((v) => v >= max) ?? 10 * p);
}

function shortDate(date: string): string {
  const [, m, d] = date.split('-');
  return `${Number(d)}/${Number(m)}`;
}
