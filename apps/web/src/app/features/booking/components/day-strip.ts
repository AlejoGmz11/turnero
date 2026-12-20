import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { addDaysISO, dayOfMonth, monthShort, weekdayShort } from '../../../core/util/tz';

/** Tira horizontal de días para elegir fecha. Trabaja con fechas locales (YYYY-MM-DD) del negocio. */
@Component({
  selector: 'app-day-strip',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="strip" role="group" aria-label="Elegí un día">
      @for (d of days(); track d) {
        <button type="button" class="day" [attr.aria-pressed]="d === selected()" (click)="pick.emit(d)">
          <span class="dow">{{ weekday(d) }}</span>
          <span class="num">{{ num(d) }}</span>
          <span class="mon">{{ month(d) }}</span>
        </button>
      }
    </div>
  `,
  styles: `
    .strip { display: flex; gap: 10px; overflow-x: auto; padding: 2px 2px 12px; scroll-snap-type: x proximity; scrollbar-color: var(--line) transparent; scrollbar-width: thin; }
    .day { flex: none; width: 70px; scroll-snap-align: start; display: flex; flex-direction: column; align-items: center; gap: 0; padding: 9px 4px 8px; border: 2px solid var(--line); background: var(--bg-2); border-radius: 14px; cursor: pointer; transition: transform 0.1s, border-color 0.12s; }
    .day:hover { border-color: var(--accent); transform: translateY(-2px); }
    .day[aria-pressed='true'] { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); box-shadow: 0 4px 0 var(--accent-edge); }
    .dow { font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.1em; opacity: 0.8; font-weight: 600; }
    .num { font-family: var(--display); font-size: 2rem; font-weight: 800; line-height: 1; }
    .mon { font-size: 0.72rem; opacity: 0.75; text-transform: uppercase; letter-spacing: 0.06em; }
  `,
})
export class DayStrip {
  readonly start = input.required<string>();
  readonly count = input(21);
  readonly selected = input<string | null>(null);
  readonly pick = output<string>();

  protected readonly days = computed(() => Array.from({ length: this.count() }, (_, i) => addDaysISO(this.start(), i)));
  protected readonly weekday = weekdayShort;
  protected readonly num = dayOfMonth;
  protected readonly month = monthShort;
}
