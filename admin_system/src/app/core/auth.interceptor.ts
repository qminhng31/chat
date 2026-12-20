import { inject } from '@angular/core';
import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { Router } from '@angular/router';
import { catchError, switchMap, throwError } from 'rxjs';
import { AuthStore } from './auth.store';
import { AuthService } from '../services/auth.service';

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.url.startsWith('/api/')) return next(req);
  const store = inject(AuthStore), auth = inject(AuthService), router = inject(Router);
  const isPublic = /^\/api\/auth\/(login|refresh|logout|register|forgot|config)(\/|$)/.test(req.url);
  let request = req.clone({ withCredentials: true, setHeaders: { 'X-Requested-With': 'chat' } });
  if (!isPublic && store.token) request = request.clone({ setHeaders: { Authorization: `Bearer ${store.token}` } });
  return next(request).pipe(catchError(error => {
    if (isPublic || !(error instanceof HttpErrorResponse) || error.status !== 401) return throwError(() => error);
    return auth.refresh().pipe(
      switchMap(data => next(request.clone({ setHeaders: { Authorization: `Bearer ${data.accessToken}` } }))),
      catchError(refreshError => {
        if (refreshError instanceof HttpErrorResponse && refreshError.status === 401) {
          store.clear(); void router.navigateByUrl('/login');
        }
        return throwError(() => refreshError);
      }),
    );
  }));
};
