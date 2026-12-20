import { inject } from '@angular/core'
import { ActivatedRouteSnapshot, CanActivateFn, Router, UrlTree } from '@angular/router'
import { catchError, map, of } from 'rxjs'
import { ListingRequiredRole, ListingsService } from '../services/listings.service'

export const listingAccessGuard: CanActivateFn = (route: ActivatedRouteSnapshot) => {
    const router = inject(Router)
    const listingsService = inject(ListingsService)

    const listingId = Number(route.paramMap.get('id'))
    const requiredRole = route.data['requiredRole'] as ListingRequiredRole | undefined

    if (!Number.isInteger(listingId) || listingId <= 0 || !requiredRole) {
        return of(router.createUrlTree(['/dashboard']))
    }

    const isAdminRoute = requiredRole === 'ADMIN'

    const buildUnavailableTree = (): UrlTree => {
        return router.createUrlTree(
            isAdminRoute
                ? ['/admin', 'listings', listingId, 'unavailable']
                : ['/listings', listingId, 'unavailable'],
            {
                queryParams: {
                    message: 'Trang nhà không khả dụng',
                },
            }
        )
    }

    return listingsService.checkAccess(listingId, requiredRole).pipe(
        map((res): boolean | UrlTree => {
            if (res?.ok) {
                return true
            }

            return buildUnavailableTree()
        }),
        catchError(() => {
            return of(buildUnavailableTree())
        })
    )
}