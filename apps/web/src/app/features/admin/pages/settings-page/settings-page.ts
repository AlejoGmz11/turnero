import { HttpClient, httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, effect, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AuthStore } from '../../../../core/auth/auth.store';
import { ToastService } from '../../../../core/services/toast.service';
import { toApiError } from '../../../../core/util/api-error';

interface BusinessSettings {
  id: string;
  slug: string;
  name: string;
  kind: string;
  timezone: string;
  slotStepMinutes: number;
  autoConfirm: boolean;
  minLeadMinutes: number;
  maxAdvanceDays: number;
  cancelLimitHours: number;
}
interface Member {
  id: string;
  name: string;
  email: string;
  createdAt: string;
  isYou: boolean;
}

const ZONES = [
  'America/Argentina/Buenos_Aires',
  'America/Argentina/Cordoba',
  'America/Argentina/Mendoza',
  'America/Montevideo',
  'America/Santiago',
  'America/Asuncion',
  'America/Lima',
  'America/Bogota',
  'America/Mexico_City',
  'Europe/Madrid',
];

/** Ajustes del negocio, equipo y contraseña. La API valida todo; acá solo se arma el formulario. */
@Component({
  selector: 'app-settings-page',
  imports: [FormsModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="stack">
      <h1>Ajustes</h1>

      @if (welcome()) {
        <div class="notice ok welcome" role="status">
          <strong>¡Tu negocio ya está online!</strong>
          Te dejamos un servicio, un recurso y horarios típicos para empezar. Revisá estos datos, ajustá
          horarios en <a routerLink="/admin/resources">Recursos</a> y compartí tu página:
          <a [href]="publicUrl()" target="_blank" rel="noopener">{{ publicUrl() }}</a>
        </div>
      }

      @if (biz(); as b) {
        <section class="card stack">
          <div class="row"><h2 class="grow">Tu negocio</h2><a class="btn sm" [href]="publicUrl()" target="_blank" rel="noopener">Ver página pública ↗</a></div>
          <div class="grid">
            <label class="field">Nombre<input class="input" [(ngModel)]="b.name" name="name" /></label>
            <label class="field">Rubro
              <select class="input" [(ngModel)]="b.kind" name="kind">
                <option value="futbol5">Canchas</option><option value="barberia">Barbería</option><option value="peluqueria">Peluquería</option><option value="otro">Otro</option>
              </select>
            </label>
            <label class="field">Zona horaria
              <input class="input" [(ngModel)]="b.timezone" name="tz" list="zones" />
              <datalist id="zones">@for (z of ZONES; track z) { <option [value]="z"></option> }</datalist>
            </label>
            <label class="field">Los turnos arrancan cada
              <select class="input" [(ngModel)]="b.slotStepMinutes" name="step">
                @for (s of [5, 10, 15, 20, 30, 45, 60, 90, 120]; track s) { <option [ngValue]="s">{{ s }} minutos</option> }
              </select>
            </label>
            <label class="field">Anticipación mínima (minutos)<input class="input" type="number" min="0" [(ngModel)]="b.minLeadMinutes" name="lead" /></label>
            <label class="field">Se puede reservar hasta (días)<input class="input" type="number" min="1" max="365" [(ngModel)]="b.maxAdvanceDays" name="adv" /></label>
            <label class="field">Cancelar o cambiar hasta (horas antes)<input class="input" type="number" min="0" [(ngModel)]="b.cancelLimitHours" name="cancel" /></label>
            <label class="check"><input type="checkbox" [(ngModel)]="b.autoConfirm" name="auto" /> Confirmar las reservas online al instante (si no, quedan pendientes hasta que las confirmes)</label>
          </div>
          <p class="small muted">Los cambios de grilla y zona horaria valen para las reservas nuevas: los turnos ya tomados no se mueven.</p>
          <div><button type="button" class="btn primary" [disabled]="saving()" (click)="save(b)">{{ saving() ? 'Guardando…' : 'Guardar cambios' }}</button></div>
        </section>
      } @else {
        <div class="skeleton" style="height: 320px"></div>
      }

      <section class="card stack">
        <h2>Equipo</h2>
        <p class="small muted">Quienes atienden el panel con su propio usuario: ven y gestionan los turnos de este negocio.</p>
        @if (users.hasValue()) {
          <ul class="team">
            @for (u of users.value().users; track u.id) {
              <li>
                <div><strong>{{ u.name }}</strong>@if (u.isYou) { <span class="badge warn">vos</span> }<div class="small muted">{{ u.email }}</div></div>
                @if (!u.isYou) { <button type="button" class="btn sm danger" (click)="remove(u)">Quitar</button> }
              </li>
            }
          </ul>
        }
        <form class="grid add" (ngSubmit)="addUser()">
          <label class="field">Nombre<input class="input" [(ngModel)]="newUser.name" name="nu-name" required /></label>
          <label class="field">Email<input class="input" type="email" [(ngModel)]="newUser.email" name="nu-email" required /></label>
          <label class="field">Contraseña inicial<input class="input" type="password" autocomplete="new-password" [(ngModel)]="newUser.password" name="nu-pass" required /></label>
          <div class="field end"><button type="submit" class="btn">Sumar al equipo</button></div>
        </form>
      </section>

      <section class="card stack">
        <h2>Tu contraseña</h2>
        <form class="grid" (ngSubmit)="changePassword()">
          <label class="field">Actual<input class="input" type="password" autocomplete="current-password" [(ngModel)]="pass.current" name="p-cur" required /></label>
          <label class="field">Nueva<input class="input" type="password" autocomplete="new-password" [(ngModel)]="pass.next" name="p-new" required /></label>
          <div class="field end"><button type="submit" class="btn">Cambiar contraseña</button></div>
        </form>
      </section>
    </div>
  `,
  styles: `
    h1 { font-size: 2.2rem; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 14px; }
    .field { display: flex; flex-direction: column; gap: 6px; font-weight: 600; font-size: 0.9rem; }
    .field.end { justify-content: flex-end; }
    .check { grid-column: 1 / -1; display: flex; gap: 10px; align-items: center; font-weight: 500; }
    .check input { width: 18px; height: 18px; accent-color: var(--accent); }
    .team { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    .team li { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 10px 0; border-bottom: 1px solid var(--row-line); }
    .team li:last-child { border-bottom: 0; }
    .team .badge { margin-left: 8px; }
    .welcome { line-height: 1.6; }
    .welcome strong { display: block; font-size: 1.1rem; }
  `,
})
export class SettingsPage {
  readonly bienvenida = input<string>();

  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthStore);
  private readonly toast = inject(ToastService);

  protected readonly ZONES = ZONES;
  protected readonly welcome = signal(false);
  protected readonly saving = signal(false);
  /** Copia editable de los ajustes (el formulario la modifica; se envía con "Guardar"). */
  protected readonly biz = signal<BusinessSettings | null>(null);
  private readonly business = httpResource<{ business: BusinessSettings }>(() => '/api/admin/business');
  protected readonly users = httpResource<{ users: Member[] }>(() => '/api/admin/users');
  protected newUser = { name: '', email: '', password: '' };
  protected pass = { current: '', next: '' };

  constructor() {
    effect(() => {
      if (this.business.hasValue()) this.biz.set({ ...this.business.value().business });
    });
    effect(() => this.welcome.set(this.bienvenida() === '1'));
  }

  protected publicUrl(): string {
    return `${location.origin}/b/${this.biz()?.slug ?? this.auth.user()?.business.slug ?? ''}`;
  }

  protected async save(b: BusinessSettings): Promise<void> {
    this.saving.set(true);
    try {
      const { id: _id, slug: _slug, ...patch } = b;
      await firstValueFrom(this.http.patch('/api/admin/business', patch));
      await this.auth.refresh();
      this.business.reload();
      this.toast.success('Ajustes guardados');
    } catch (err) {
      this.toast.error(toApiError(err).message);
    } finally {
      this.saving.set(false);
    }
  }

  protected async addUser(): Promise<void> {
    try {
      await firstValueFrom(this.http.post('/api/admin/users', this.newUser));
      this.newUser = { name: '', email: '', password: '' };
      this.users.reload();
      this.toast.success('Listo: ya puede ingresar con su email y esa contraseña');
    } catch (err) {
      this.toast.error(toApiError(err).message);
    }
  }

  protected async remove(u: Member): Promise<void> {
    if (!confirm(`¿Quitar a ${u.name} del equipo? Va a dejar de poder entrar al panel.`)) return;
    try {
      await firstValueFrom(this.http.delete(`/api/admin/users/${u.id}`));
      this.users.reload();
    } catch (err) {
      this.toast.error(toApiError(err).message);
    }
  }

  protected async changePassword(): Promise<void> {
    try {
      await firstValueFrom(this.http.post('/api/auth/password', this.pass));
      this.pass = { current: '', next: '' };
      this.toast.success('Contraseña actualizada');
    } catch (err) {
      this.toast.error(toApiError(err).message);
    }
  }
}
