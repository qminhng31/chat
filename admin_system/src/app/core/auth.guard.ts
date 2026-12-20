import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthStore } from './auth.store';
export const authGuard: CanActivateFn = (_route, state) => inject(AuthStore).user() ? true : inject(Router).createUrlTree(['/login'], { queryParams: { returnUrl: state.url } });
export const adminGuard: CanActivateFn = () => inject(AuthStore).user()?.role === 'ADMIN' ? true : inject(Router).createUrlTree(['/dashboard']);
