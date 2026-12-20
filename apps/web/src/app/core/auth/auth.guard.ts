import { inject } from '@angular/core';
import { Router, type CanActivateFn } from '@angular/router';
import { AuthStore } from './auth.store';

/** Protege el panel: sin sesión redirige (UrlTree) al login; con sesión carga el usuario antes de entrar. */
export const authGuard: CanActivateFn = async () => {
  const auth = inject(AuthStore);
  const router = inject(Router);
  if (!auth.isAuthenticated()) return router.parseUrl('/admin/login');
  await auth.restore();
  return auth.isAuthenticated() ? true : router.parseUrl('/admin/login');
};
