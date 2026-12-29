import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import type { SessionUser } from '../models/api.models';

const TOKEN_KEY = 'turnero.token';

export interface RegisterInput {
  businessName: string;
  slug?: string;
  kind: 'futbol5' | 'barberia' | 'peluqueria' | 'otro';
  ownerName: string;
  email: string;
  password: string;
}

/** Sesión del panel: el JWT vive en localStorage y el usuario se valida contra /auth/me al arrancar. */
@Injectable({ providedIn: 'root' })
export class AuthStore {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);

  private readonly _token = signal<string | null>(localStorage.getItem(TOKEN_KEY));
  private readonly _user = signal<SessionUser | null>(null);

  readonly token = this._token.asReadonly();
  readonly user = this._user.asReadonly();
  readonly isAuthenticated = computed(() => this._token() !== null);

  async login(email: string, password: string): Promise<void> {
    this.start(await firstValueFrom(this.http.post<{ token: string; user: SessionUser }>('/api/auth/login', { email, password })));
  }

  /** Alta de negocio + dueño: la API devuelve la sesión ya iniciada. */
  async register(body: RegisterInput): Promise<void> {
    this.start(await firstValueFrom(this.http.post<{ token: string; user: SessionUser }>('/api/auth/register', body)));
  }

  /** Vuelve a leer el usuario (p. ej. después de renombrar el negocio en Ajustes). */
  async refresh(): Promise<void> {
    const res = await firstValueFrom(this.http.get<{ user: SessionUser }>('/api/auth/me'));
    this._user.set(res.user);
  }

  private start(res: { token: string; user: SessionUser }): void {
    localStorage.setItem(TOKEN_KEY, res.token);
    this._token.set(res.token);
    this._user.set(res.user);
  }

  /** Recupera el usuario de una sesión guardada. Si el token venció, limpia la sesión. */
  async restore(): Promise<void> {
    if (!this._token() || this._user()) return;
    try {
      const res = await firstValueFrom(this.http.get<{ user: SessionUser }>('/api/auth/me'));
      this._user.set(res.user);
    } catch {
      this.clear();
    }
  }

  logout(): void {
    this.clear();
    void this.router.navigateByUrl('/admin/login');
  }

  private clear(): void {
    localStorage.removeItem(TOKEN_KEY);
    this._token.set(null);
    this._user.set(null);
  }
}
