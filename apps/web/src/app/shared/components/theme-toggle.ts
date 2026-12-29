import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ThemeService } from '../../core/services/theme.service';

/** Botón sol/luna. El ícono muestra el tema al que se pasa, no el actual. */
@Component({
  selector: 'app-theme-toggle',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button
      type="button"
      class="tt"
      (click)="theme.toggle()"
      [attr.aria-label]="theme.theme() === 'light' ? 'Pasar a modo oscuro' : 'Pasar a modo claro'"
      [title]="theme.theme() === 'light' ? 'Modo oscuro' : 'Modo claro'"
    >
      @if (theme.theme() === 'light') {
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 14.6A8.5 8.5 0 0 1 9.4 3.5a8.5 8.5 0 1 0 11.1 11.1Z" /></svg>
      } @else {
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="4.5" />
          <path d="M12 1.8v2.6M12 19.6v2.6M4.8 4.8l1.8 1.8M17.4 17.4l1.8 1.8M1.8 12h2.6M19.6 12h2.6M4.8 19.2l1.8-1.8M17.4 6.6l1.8-1.8" />
        </svg>
      }
    </button>
  `,
  styles: `
    .tt { display: inline-grid; place-items: center; width: 38px; height: 38px; border-radius: 12px; border: 1px solid var(--line); background: var(--surface-2); color: var(--ink); cursor: pointer; box-shadow: 0 3px 0 var(--btn-edge); transition: transform 0.15s; }
    .tt:hover { transform: rotate(-12deg) translateY(-1px); }
    .tt:active { transform: translateY(2px); box-shadow: 0 1px 0 var(--btn-edge); }
    svg { width: 20px; height: 20px; fill: currentColor; stroke: currentColor; stroke-width: 2; stroke-linecap: round; }
    svg path:only-child { stroke: none; }
    @media (prefers-reduced-motion: reduce) { .tt { transition: none; } }
  `,
})
export class ThemeToggle {
  protected readonly theme = inject(ThemeService);
}
