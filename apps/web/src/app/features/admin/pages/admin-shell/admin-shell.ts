import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthStore } from '../../../../core/auth/auth.store';
import { ThemeToggle } from '../../../../shared/components/theme-toggle';

@Component({
  selector: 'app-admin-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, ThemeToggle],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="bar">
      <div class="inner">
        <span class="brand"><i class="ball-logo"></i>{{ auth.user()?.business?.name }}</span>
        <nav aria-label="Secciones del panel">
          <a routerLink="calendar" routerLinkActive="active">Calendario</a>
          <a routerLink="bookings" routerLinkActive="active">Reservas</a>
          <a routerLink="metrics" routerLinkActive="active">Métricas</a>
          <a routerLink="resources" routerLinkActive="active">Recursos</a>
          <a routerLink="notifications" routerLinkActive="active">Notificaciones</a>
          <a routerLink="settings" routerLinkActive="active">Ajustes</a>
        </nav>
        <span class="grow"></span>
        @if (auth.user(); as u) {
          <a class="small pub" [routerLink]="['/b', u.business.slug]" target="_blank" aria-label="Ver página pública"><span class="long">Ver página pública </span>↗</a>
        }
        <app-theme-toggle />
        <button type="button" class="btn sm" (click)="auth.logout()">Salir</button>
      </div>
    </header>
    <div class="container wide"><router-outlet /></div>
  `,
  styles: `
    .bar { background: var(--bar); backdrop-filter: blur(10px); border-bottom: 1px solid var(--line); position: sticky; top: 0; z-index: 10; }
    .inner { max-width: 1240px; margin: 0 auto; padding: 10px 16px; display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
    .brand { display: inline-flex; align-items: center; gap: 10px; font-family: var(--display); font-weight: 800; font-size: 1.6rem; text-transform: uppercase; letter-spacing: 0.015em; }
    .brand .ball-logo { width: 28px; height: 28px; }
    nav { display: flex; gap: 2px; flex-wrap: wrap; }
    nav a { text-decoration: none; color: var(--muted); font-weight: 600; padding: 7px 11px; border-radius: 10px; }
    nav a:hover { background: var(--surface); color: var(--ink); }
    nav a.active { color: var(--accent-ink); background: var(--accent); box-shadow: 0 3px 0 var(--accent-edge); }
    /* Pantallas medianas: el link a la página pública queda solo como ícono para que la barra entre en una línea. */
    @media (max-width: 1320px) { .pub .long { display: none; } .pub { font-size: 1.2rem; text-decoration: none; } .brand { font-size: 1.35rem; } }
    /* Celular: marca y salir arriba; las secciones en una tira que se desliza de costado. */
    @media (max-width: 760px) {
      .inner { gap: 10px; }
      .brand { font-size: 1.25rem; flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: block; }
      .brand .ball-logo { display: none; }
      nav { order: 3; flex: 1 1 100%; flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; margin: 0 -16px; padding: 0 16px 4px; }
      nav a { white-space: nowrap; }
      .pub .long { display: none; }
      .inner > .grow { display: none; }
      .pub { font-size: 1.2rem; text-decoration: none; }
    }
  `,
})
export class AdminShell {
  protected readonly auth = inject(AuthStore);
}
