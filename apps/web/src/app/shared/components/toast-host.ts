import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ToastService } from '../../core/services/toast.service';

@Component({
  selector: 'app-toast-host',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="toasts" aria-live="polite">
      @for (t of toasts.toasts(); track t.id) {
        <div [class]="'toast ' + t.kind" role="status">
          <span>{{ t.message }}</span>
          <button type="button" class="x" aria-label="Cerrar aviso" (click)="toasts.dismiss(t.id)">×</button>
        </div>
      }
    </div>
  `,
  styles: `
    .toasts { position: fixed; right: 16px; bottom: 16px; display: flex; flex-direction: column; gap: 10px; z-index: 100; max-width: min(400px, calc(100vw - 32px)); }
    .toast { display: flex; gap: 12px; align-items: flex-start; justify-content: space-between; padding: 13px 16px; border-radius: 14px; background: var(--surface-2); color: var(--ink); border: 1.5px solid var(--line); box-shadow: 0 5px 0 var(--btn-edge), 0 18px 40px rgb(0 0 0 / 55%); font-size: 0.95rem; font-weight: 500; animation: in 0.18s ease-out; }
    .toast.success { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); box-shadow: 0 5px 0 var(--accent-edge), 0 18px 40px rgb(0 0 0 / 55%); }
    .toast.error { background: var(--danger-soft); border-color: var(--danger); color: var(--danger-ink); box-shadow: 0 5px 0 var(--danger-edge), 0 18px 40px rgb(0 0 0 / 55%); }
    .x { background: transparent; border: 0; color: inherit; font-size: 1.3rem; line-height: 1; cursor: pointer; opacity: 0.75; padding: 0; }
    @keyframes in { from { opacity: 0; transform: translateY(8px); } }
    /* Los errores (p. ej. "te ganaron el horario") entran con un sacudón corto para que no pasen desapercibidos. */
    .toast.error { animation: in 0.18s ease-out, shake 0.42s 0.18s cubic-bezier(0.36, 0.07, 0.19, 0.97); }
    @keyframes shake { 15%, 85% { transform: translateX(-2px); } 30%, 70% { transform: translateX(5px); } 45%, 60% { transform: translateX(-6px); } }
    @media (prefers-reduced-motion: reduce) { .toast, .toast.error { animation: none; } }
  `,
})
export class ToastHost {
  protected readonly toasts = inject(ToastService);
}
