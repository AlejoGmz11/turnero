import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Pitch3d } from '../../../../shared/components/pitch-3d';
import { ThemeToggle } from '../../../../shared/components/theme-toggle';

const KIND_LABELS: Record<string, { label: string; blurb: string }> = {
  futbol5: { label: 'Canchas de fútbol 5', blurb: 'Elegí cancha, día y horario. Reservá en segundos.' },
  barberia: { label: 'Barbería', blurb: 'Corte, barba o ambos, con el profesional que prefieras.' },
  peluqueria: { label: 'Peluquería', blurb: 'Pedí tu turno sin llamar ni esperar respuesta.' },
};

@Component({
  selector: 'app-home-page',
  imports: [RouterLink, Pitch3d, ThemeToggle],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="page">
      <nav class="top">
        <span class="logo"><i class="ball-logo"></i>Turnero</span>
        <span class="grow"></span>
        <a href="#negocios" class="link">Reservar</a>
        <a routerLink="/registro" class="link">Sumá tu negocio</a>
        <a routerLink="/admin/login" class="link">Panel del dueño</a>
        <a href="#negocios" class="btn primary">Sacar turno</a>
        <app-theme-toggle />
      </nav>

      <section class="hero">
        <div class="copy">
          <span class="pill">Reservas online</span>
          <h1>Tu turno.<br /><em>Tu hora.</em><br />Sin llamar.</h1>
          <p>Elegí negocio, día y horario. Si alguien te gana de mano, te mostramos al instante lo que sigue libre.</p>
          <div class="row">
            <a href="#negocios" class="btn primary big">Reservar ahora</a>
            <a routerLink="/admin/login" class="btn big">Soy el dueño</a>
          </div>
        </div>
        <app-pitch-3d class="art" />
      </section>

      <section id="negocios" class="stack biz">
        <div class="row">
          <h2>Elegí dónde reservar</h2>
        </div>
        @if (businesses.isLoading()) {
          <div class="choice-grid"><div class="skeleton" style="height: 120px"></div><div class="skeleton" style="height: 120px"></div></div>
        } @else if (businesses.error()) {
          <div class="notice error" role="alert">
            No pudimos cargar los negocios. ¿Está levantada la API?
            <button type="button" class="btn sm" (click)="businesses.reload()">Reintentar</button>
          </div>
        } @else if (businesses.hasValue()) {
          <div class="choice-grid">
            @for (b of businesses.value().businesses; track b.slug) {
              <a class="choice" [routerLink]="['/b', b.slug]">
                <span class="small muted">{{ kind(b.kind).label }}</span>
                <span class="t">{{ b.name }}</span>
                <span class="small">{{ kind(b.kind).blurb }}</span>
              </a>
            } @empty {
              <p class="empty">Todavía no hay negocios cargados. Corré <code>npm run seed</code>.</p>
            }
          </div>
        }
      </section>
    </main>
  `,
  styles: `
    .page { max-width: 1240px; margin: 0 auto; padding: 22px 28px 72px; display: flex; flex-direction: column; gap: 56px; }
    .top { display: flex; align-items: center; gap: 22px; flex-wrap: wrap; }
    .logo { display: inline-flex; align-items: center; gap: 12px; font-family: var(--display); font-weight: 800; font-size: 1.9rem; text-transform: uppercase; }
    .link { color: var(--ink-2); font-weight: 500; }
    .hero { display: grid; grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr); gap: 16px; align-items: center; }
    .copy { display: flex; flex-direction: column; gap: 24px; }
    .pill { align-self: flex-start; background: var(--surface); border: 1px solid var(--line); color: var(--accent-text); border-radius: 999px; padding: 7px 16px; font-weight: 600; font-size: 0.82rem; letter-spacing: 0.1em; text-transform: uppercase; }
    h1 { font-size: clamp(3.4rem, 8vw, 6.5rem); line-height: 0.92; }
    h1 em { font-style: normal; color: var(--accent-display); text-shadow: 0 0 38px rgb(255 195 0 / 40%); }
    .copy p { max-width: 460px; font-size: 1.2rem; color: var(--ink-2); line-height: 1.5; }
    .btn.big { padding: 15px 28px; font-size: 1.1rem; border-radius: 14px; }
    .biz h2 { font-size: 3rem; }
    @media (max-width: 900px) { .hero { grid-template-columns: 1fr; } .art { order: -1; } }
  `,
})
export class HomePage {
  protected readonly businesses = httpResource<{ businesses: { slug: string; name: string; kind: string }[] }>(() => '/api/public/businesses');
  protected kind(k: string) {
    return KIND_LABELS[k] ?? { label: k, blurb: 'Reservá tu turno online.' };
  }
}
