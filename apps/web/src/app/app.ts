import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { ThemeService } from './core/services/theme.service';
import { ToastHost } from './shared/components/toast-host';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, ToastHost],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <router-outlet />
    <app-toast-host />
  `,
})
export class App {
  // Se instancia al arrancar para aplicar el tema guardado (o el del sistema) antes de la primera pantalla.
  protected readonly theme = inject(ThemeService);
}
