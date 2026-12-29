import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormField, FormRoot, form, required, validate } from '@angular/forms/signals';
import { Router, RouterLink } from '@angular/router';
import { AuthStore } from '../../../../core/auth/auth.store';
import { toApiError } from '../../../../core/util/api-error';

@Component({
  selector: 'app-login-page',
  imports: [FormField, FormRoot, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="container stack" style="max-width: 420px">
      <a routerLink="/" class="small">← Volver</a>
      <h1>Panel del negocio</h1>
      <form [formRoot]="loginForm" class="card stack" novalidate>
        <div class="field">
          <label for="email">Email</label>
          <input id="email" class="input" type="email" autocomplete="username" [formField]="loginForm.email" />
          @if (loginForm.email().touched() && loginForm.email().invalid()) {
            <span class="field-error">{{ loginForm.email().errors()[0].message }}</span>
          }
        </div>
        <div class="field">
          <label for="password">Contraseña</label>
          <input id="password" class="input" type="password" autocomplete="current-password" [formField]="loginForm.password" />
          @if (loginForm.password().touched() && loginForm.password().invalid()) {
            <span class="field-error">{{ loginForm.password().errors()[0].message }}</span>
          }
        </div>
        @if (error()) { <div class="notice error" role="alert">{{ error() }}</div> }
        <button type="submit" class="btn primary block" [disabled]="loginForm().submitting()">
          {{ loginForm().submitting() ? 'Ingresando…' : 'Ingresar' }}
        </button>
        <p class="small">¿Todavía no tenés cuenta? <a routerLink="/registro">Sumá tu negocio gratis</a>.</p>
        <p class="small muted">Demo: <code>owner&#64;barberia.demo</code> o <code>owner&#64;futbol5.demo</code> (contraseña <code>demo1234</code>).</p>
      </form>
    </main>
  `,
})
export class LoginPage {
  private readonly auth = inject(AuthStore);
  private readonly router = inject(Router);

  protected readonly error = signal<string | null>(null);
  private readonly model = signal({ email: '', password: '' });

  protected readonly loginForm = form(
    this.model,
    (path) => {
      required(path.email, { message: 'Ingresá tu email' });
      validate(path.email, ({ value }) => (value() && !/^[^\s@]+@[^\s@]+$/.test(value().trim()) ? { kind: 'email', message: 'El email no es válido' } : null));
      required(path.password, { message: 'Ingresá tu contraseña' });
    },
    {
      submission: {
        action: async () => {
          this.error.set(null);
          try {
            await this.auth.login(this.model().email.trim(), this.model().password);
            await this.router.navigateByUrl('/admin');
            return undefined;
          } catch (err) {
            this.error.set(toApiError(err).message);
            return undefined;
          }
        },
      },
    },
  );
}
