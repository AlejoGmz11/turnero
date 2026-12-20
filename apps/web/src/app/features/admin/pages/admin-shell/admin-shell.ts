import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthStore } from '../../../../core/auth/auth.store';

@Component({
  selector: 'app-admin-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="bar">
      <div class="inner">
        <span class="brand"><i class="ball-logo"></i>{{ auth.user()?.business?.name }}</span>
        <nav aria-label="Secciones del panel">
          <a routerLink="calendar" routerLinkActive="active">Calendario</a>
          <a routerLink="bookings" routerLinkActive="active">Reservas</a>
          <a routerLink="resources" routerLinkActive="active">Recursos</a>
          <a routerLink="notifications" routerLinkActive="active">Notificaciones</a>
        </nav>
        <span class="grow"></span>
        @if (auth.user(); as u) {
          <a class="small" [routerLink]="['/b', u.business.slug]" target="_blank">Ver página pública ↗</a>
        }
        <button type="button" class="btn sm" (click)="auth.logout()">Salir</button>
      </div>
    </header>
    <div class="container wide"><router-outlet /></div>
  `,
  styles: `
    .bar { background: rgb(0 8 20 / 82%); backdrop-filter: blur(10px); border-bottom: 1px solid var(--line); position: sticky; top: 0; z-index: 10; }
    .inner { max-width: 1240px; margin: 0 auto; padding: 10px 16px; display: flex; align-items: center; gap: 18px; flex-wrap: wrap; }
    .brand { display: inline-flex; align-items: center; gap: 10px; font-family: var(--display); font-weight: 800; font-size: 1.6rem; text-transform: uppercase; letter-spacing: 0.015em; }
    .brand .ball-logo { width: 28px; height: 28px; }
    nav { display: flex; gap: 4px; flex-wrap: wrap; }
    nav a { text-decoration: none; color: var(--muted); font-weight: 600; padding: 7px 14px; border-radius: 10px; }
    nav a:hover { background: var(--surface); color: #fff; }
    nav a.active { color: var(--accent-ink); background: var(--accent); box-shadow: 0 3px 0 var(--accent-edge); }
  `,
})
export class AdminShell {
  protected readonly auth = inject(AuthStore);
}
