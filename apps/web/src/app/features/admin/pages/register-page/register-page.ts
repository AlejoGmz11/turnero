import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormField, FormRoot, form, maxLength, minLength, pattern, required, validate } from '@angular/forms/signals';
import { Router, RouterLink } from '@angular/router';
import { AuthStore, type RegisterInput } from '../../../../core/auth/auth.store';
import { toApiError } from '../../../../core/util/api-error';
import { ThemeToggle } from '../../../../shared/components/theme-toggle';

const KINDS: { value: RegisterInput['kind']; label: string; hint: string }[] = [
  { value: 'futbol5', label: 'Canchas', hint: 'Fútbol 5, pádel, tenis' },
  { value: 'barberia', label: 'Barbería', hint: 'Cortes y barba' },
  { value: 'peluqueria', label: 'Peluquería', hint: 'Cortes, color, peinados' },
  { value: 'otro', label: 'Otro', hint: 'Consultorio, estudio…' },
];

/** Misma regla que la API (accounts.schemas.ts). */
export function slugify(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
    .replace(/-+$/g, '');
}

@Component({
  selector: 'app-register-page',
  imports: [FormField, FormRoot, RouterLink, ThemeToggle],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="container stack" style="max-width: 620px">
      <div class="row"><a routerLink="/" class="small">← Volver</a><span class="grow"></span><app-theme-toggle /></div>
      <header class="stack sm">
        <span class="eyebrow">Gratis, en dos minutos</span>
        <h1>Sumá tu negocio</h1>
        <p class="muted">Te creamos la página de reservas con un servicio y horarios típicos de tu rubro. Después ajustás todo desde el panel.</p>
      </header>

      <form [formRoot]="regForm" class="card stack" novalidate>
        <fieldset class="kinds">
          <legend>¿Qué tipo de negocio es?</legend>
          @for (k of KINDS; track k.value) {
            <button type="button" class="choice" [attr.aria-pressed]="model().kind === k.value" (click)="setKind(k.value)">
              <span class="t">{{ k.label }}</span>
              <span class="small muted">{{ k.hint }}</span>
            </button>
          }
        </fieldset>

        <div class="field">
          <label for="r-biz">Nombre del negocio</label>
          <input id="r-biz" class="input" autocomplete="organization" [formField]="regForm.businessName" />
          @if (regForm.businessName().touched() && regForm.businessName().invalid()) { <span class="field-error">{{ regForm.businessName().errors()[0].message }}</span> }
        </div>
        <div class="field">
          <label for="r-slug">Dirección de tu página</label>
          <div class="slug">
            <span class="prefix">{{ origin }}/b/</span>
            <input id="r-slug" class="input" autocapitalize="off" spellcheck="false" [placeholder]="autoSlug() || 'mi-negocio'" [formField]="regForm.slug" />
          </div>
          <span class="small muted">Si la dejás vacía usamos <code>{{ autoSlug() || 'mi-negocio' }}</code>.</span>
          @if (regForm.slug().touched() && regForm.slug().invalid()) { <span class="field-error">{{ regForm.slug().errors()[0].message }}</span> }
        </div>
        <div class="grid2">
          <div class="field">
            <label for="r-name">Tu nombre</label>
            <input id="r-name" class="input" autocomplete="name" [formField]="regForm.ownerName" />
            @if (regForm.ownerName().touched() && regForm.ownerName().invalid()) { <span class="field-error">{{ regForm.ownerName().errors()[0].message }}</span> }
          </div>
          <div class="field">
            <label for="r-email">Email</label>
            <input id="r-email" class="input" type="email" autocomplete="username" [formField]="regForm.email" />
            @if (regForm.email().touched() && regForm.email().invalid()) { <span class="field-error">{{ regForm.email().errors()[0].message }}</span> }
          </div>
        </div>
        <div class="field">
          <label for="r-pass">Contraseña</label>
          <input id="r-pass" class="input" type="password" autocomplete="new-password" [formField]="regForm.password" />
          <span class="small muted">8 caracteres o más, con letras y números.</span>
          @if (regForm.password().touched() && regForm.password().invalid()) { <span class="field-error">{{ regForm.password().errors()[0].message }}</span> }
        </div>

        @if (error()) { <div class="notice error" role="alert">{{ error() }}</div> }
        <button type="submit" class="btn primary block" [disabled]="regForm().submitting()">
          {{ regForm().submitting() ? 'Creando tu negocio…' : 'Crear mi página de reservas' }}
        </button>
        <p class="small muted">¿Ya tenés cuenta? <a routerLink="/admin/login">Ingresá</a>.</p>
      </form>
    </main>
  `,
  styles: `
    .kinds { border: 0; padding: 0; margin: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 10px; }
    .kinds legend { font-weight: 600; margin-bottom: 8px; padding: 0; }
    .grid2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 14px; }
    .slug { display: flex; align-items: stretch; }
    .prefix { display: inline-flex; align-items: center; padding: 0 10px; border: 1px solid var(--line); border-right: 0; border-radius: 12px 0 0 12px; background: var(--bg-2); color: var(--muted); font-size: 0.85rem; white-space: nowrap; max-width: 45%; overflow: hidden; text-overflow: ellipsis; }
    .slug .input { border-radius: 0 12px 12px 0; min-width: 0; }
  `,
})
export class RegisterPage {
  private readonly auth = inject(AuthStore);
  private readonly router = inject(Router);

  protected readonly KINDS = KINDS;
  protected readonly origin = location.host;
  protected readonly error = signal<string | null>(null);
  protected readonly model = signal({ kind: 'barberia' as RegisterInput['kind'], businessName: '', slug: '', ownerName: '', email: '', password: '' });
  protected readonly autoSlug = computed(() => slugify(this.model().businessName));

  protected readonly regForm = form(
    this.model,
    (p) => {
      required(p.businessName, { message: 'Ingresá el nombre del negocio' });
      minLength(p.businessName, 2, { message: 'Muy corto' });
      maxLength(p.businessName, 80, { message: 'Máximo 80 caracteres' });
      pattern(p.slug, /^$|^[a-z0-9]+(-[a-z0-9]+)*$/, { message: 'Solo minúsculas, números y guiones' });
      validate(p.slug, ({ value }) => (value() && value().length < 3 ? { kind: 'short', message: 'Al menos 3 caracteres' } : null));
      required(p.ownerName, { message: 'Ingresá tu nombre' });
      minLength(p.ownerName, 2, { message: 'Muy corto' });
      required(p.email, { message: 'Ingresá tu email' });
      validate(p.email, ({ value }) => (value() && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value().trim()) ? { kind: 'email', message: 'El email no es válido' } : null));
      required(p.password, { message: 'Elegí una contraseña' });
      validate(p.password, ({ value }) =>
        value() && (value().length < 8 || !/[a-zA-Z]/.test(value()) || !/\d/.test(value())) ? { kind: 'weak', message: '8 o más caracteres, con letras y números' } : null,
      );
    },
    {
      submission: {
        action: async () => {
          this.error.set(null);
          const m = this.model();
          try {
            await this.auth.register({
              kind: m.kind,
              businessName: m.businessName.trim(),
              ...(m.slug.trim() ? { slug: m.slug.trim() } : {}),
              ownerName: m.ownerName.trim(),
              email: m.email.trim(),
              password: m.password,
            });
            await this.router.navigateByUrl('/admin/settings?bienvenida=1');
            return undefined;
          } catch (err) {
            this.error.set(toApiError(err).message);
            return undefined;
          }
        },
      },
    },
  );

  protected setKind(kind: RegisterInput['kind']): void {
    this.model.update((m) => ({ ...m, kind }));
  }
}
