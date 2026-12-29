import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { formatTime } from '../../../core/util/tz';

export interface SlotOption {
  startAt: string;
  endAt: string;
}

/** Grilla de horarios libres, en la hora local del negocio. Fichas extruidas que se hunden al apretarlas. */
@Component({
  selector: 'app-slot-grid',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (loading()) {
      <div class="grid" aria-busy="true">
        @for (i of placeholders; track i) { <div class="skeleton ph"></div> }
      </div>
    } @else if (slots().length === 0) {
      <p class="muted empty-msg">{{ emptyText() }}</p>
    } @else {
      <div class="grid" role="group" aria-label="Horarios disponibles">
        @for (s of slots(); track s.startAt; let i = $index) {
          <!-- Entran en cascada; si otro los reserva, se "caen" de la grilla en vez de desaparecer de golpe. -->
          <button
            type="button"
            class="slot"
            animate.enter="slot-in"
            animate.leave="slot-out"
            [style.--i]="i"
            [attr.aria-pressed]="s.startAt === selected()"
            (click)="pick.emit(s.startAt)"
          >
            {{ time(s.startAt) }}
          </button>
        }
      </div>
    }
  `,
  styles: `
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(92px, 1fr)); gap: 12px; padding-bottom: 5px; }
    .slot { padding: 11px 0; border: 0; background: var(--slot); color: var(--slot-ink); border-radius: 12px; font-family: var(--display); font-size: 1.55rem; font-weight: 800; cursor: pointer; font-variant-numeric: tabular-nums; box-shadow: 0 5px 0 var(--slot-edge); transition: transform 0.1s, box-shadow 0.1s; line-height: 1.1; }
    .slot:hover { transform: translateY(-3px); box-shadow: 0 8px 0 var(--slot-edge); }
    .slot:active { transform: translateY(4px); box-shadow: 0 1px 0 var(--slot-edge); }
    .slot[aria-pressed='true'] { background: var(--accent-2); color: var(--accent-ink); box-shadow: 0 5px 0 var(--accent-edge); }
    .ph { height: 50px; }
    .empty-msg { padding: 14px 0; }
    .slot-in { animation: slot-in 0.32s cubic-bezier(0.22, 1, 0.36, 1) both; animation-delay: calc(min(var(--i, 0), 16) * 22ms); }
    @keyframes slot-in { from { opacity: 0; transform: translateY(10px) scale(0.94); } }
    .slot-out { animation: slot-out 0.38s cubic-bezier(0.55, 0, 1, 0.45) both; pointer-events: none; }
    @keyframes slot-out {
      0% { background: var(--danger); color: #fff; }
      30% { transform: rotate(-4deg); }
      100% { opacity: 0; transform: translateY(22px) rotate(8deg) scale(0.85); background: var(--danger); }
    }
    @media (prefers-reduced-motion: reduce) { .slot { transition: none; } .slot-in, .slot-out { animation: none; } }
  `,
})
export class SlotGrid {
  readonly slots = input.required<SlotOption[]>();
  readonly timezone = input.required<string>();
  readonly selected = input<string | null>(null);
  readonly loading = input(false);
  readonly emptyText = input('No quedan horarios libres para este día. Probá con otro.');
  readonly pick = output<string>();

  protected readonly placeholders = Array.from({ length: 12 }, (_, i) => i);
  protected time(iso: string): string {
    return formatTime(iso, this.timezone());
  }
}
