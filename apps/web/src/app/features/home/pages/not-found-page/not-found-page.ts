import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';

@Component({
  selector: 'app-not-found-page',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="container stack center">
      <h1>No encontramos esa página</h1>
      <p class="muted">Revisá el link o volvé al inicio.</p>
      <div><a class="btn primary" routerLink="/">Ir al inicio</a></div>
    </main>
  `,
})
export class NotFoundPage {}
