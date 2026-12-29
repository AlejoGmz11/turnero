import { HttpErrorResponse, type HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, throwError } from 'rxjs';
import { AuthStore } from './auth.store';

const needsAuth = (url: string) => url.startsWith('/api/admin') || url === '/api/auth/me' || url === '/api/auth/password';

/**
 * Adjunta el JWT solo a las rutas del panel (el login y la API pública nunca lo reciben) y, ante un 401,
 * cierra la sesión. El error se RE-LANZA siempre: quien hizo la petición tiene que enterarse de que falló.
 */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthStore);
  const token = auth.token();
  const outgoing = token && needsAuth(req.url) ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }) : req;

  return next(outgoing).pipe(
    catchError((err: unknown) => {
      if (err instanceof HttpErrorResponse && err.status === 401 && needsAuth(req.url) && token) auth.logout();
      return throwError(() => err);
    }),
  );
};
