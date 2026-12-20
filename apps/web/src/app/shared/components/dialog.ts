import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

/** Modal simple: backdrop, cierre con Esc o clic afuera, contenido proyectado. */
@Component({
  selector: 'app-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': 'closed.emit()' },
  template: `
    <div class="backdrop" (click)="closed.emit()"></div>
    <div class="panel" role="dialog" aria-modal="true" [attr.aria-label]="title()">
      <header>
        <h2>{{ title() }}</h2>
        <button type="button" class="x" aria-label="Cerrar" (click)="closed.emit()">×</button>
      </header>
      <div class="body"><ng-content /></div>
    </div>
  `,
  styles: `
    :host { position: fixed; inset: 0; z-index: 50; display: grid; place-items: center; padding: 16px; }
    .backdrop { position: absolute; inset: 0; background: rgb(0 8 20 / 72%); backdrop-filter: blur(3px); }
    .panel { position: relative; background: var(--surface); border: 1px solid var(--line); border-radius: 22px; width: min(580px, 100%); max-height: calc(100vh - 32px); overflow: auto; box-shadow: 0 10px 0 #00152b, 0 40px 80px rgb(0 0 0 / 65%); }
    header { display: flex; justify-content: space-between; align-items: center; padding: 20px 22px 6px; }
    .x { background: transparent; border: 0; font-size: 1.8rem; line-height: 1; cursor: pointer; color: var(--muted); }
    .x:hover { color: var(--accent-2); }
    .body { padding: 8px 22px 22px; }
  `,
})
export class Dialog {
  readonly title = input.required<string>();
  readonly closed = output<void>();
}
