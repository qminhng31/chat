import { CanActivateFn, Router } from '@angular/router';
import { inject } from '@angular/core';
import { AuthStore } from './auth.store';

function parseJwtPayload(token: string): any | null {
    try {
        const parts = token.split('.');
        if (parts.length < 2) return null;

        const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
        const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);

        const json = decodeURIComponent(
            atob(padded)
                .split('')
                .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
                .join('')
        );

        return JSON.parse(json);
    } catch {
        return null;
    }
}

export const adminGuard: CanActivateFn = () => {
    const store = inject(AuthStore);
    const router = inject(Router);

    const token = store.token;
    if (!token) {
        router.navigateByUrl('/login');
        return false;
    }

    const payload = parseJwtPayload(token);

    const role = String(payload?.role || '').toUpperCase();

    if (role === 'ADMIN') return true;

    router.navigateByUrl('/');
    return false;
};