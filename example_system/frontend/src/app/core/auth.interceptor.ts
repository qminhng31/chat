import {
    HttpErrorResponse,
    HttpEvent,
    HttpHandlerFn,
    HttpRequest,
} from "@angular/common/http"
import { inject } from "@angular/core"
import { Observable, throwError } from "rxjs"
import { catchError, finalize, switchMap, shareReplay, tap } from "rxjs/operators"
import { AuthStore } from "./auth.store"
import { AuthService } from "../services/auth.service"

let refreshInFlight$: Observable<{ accessToken: string } | any> | null = null

function isAuthUrl(url: string) {
    return (
        url.includes("/api/auth/login") ||
        url.includes("/api/auth/register") ||
        url.includes("/api/auth/refresh") ||
        url.includes("/api/auth/logout")
    )
}

function withAuthHeader(req: HttpRequest<any>, token: string | null) {
    if (!token) return req
    return req.clone({
        setHeaders: { Authorization: `Bearer ${token}` },
    })
}

export function authInterceptor(
    req: HttpRequest<any>,
    next: HttpHandlerFn
): Observable<HttpEvent<any>> {
    const store = inject(AuthStore)
    const auth = inject(AuthService)

    const isAuthEndpoint = isAuthUrl(req.url)

    // always send cookies
    let outReq = req.clone({ withCredentials: true })

    // attach access token for non-auth endpoints
    if (!isAuthEndpoint) {
        outReq = withAuthHeader(outReq, store.token)
    }

    return next(outReq).pipe(
        catchError((err) => {
            if (isAuthEndpoint) return throwError(() => err)

            if (!(err instanceof HttpErrorResponse) || err.status !== 401) {
                return throwError(() => err)
            }

            // chặn loop: request này đã retry rồi mà vẫn 401 thì clear luôn
            if (req.headers.get("x-retried") === "1") {
                store.clear()
                return throwError(() => err)
            }

            // Nếu không có token ngay từ đầu thì không refresh
            if (!store.token) {
                store.clear()
                return throwError(() => err)
            }

            // ===== single-flight refresh =====
            if (!refreshInFlight$) {
                refreshInFlight$ = auth.refresh().pipe(
                    tap((r: any) => {
                        const newToken = r?.accessToken
                        if (newToken) {
                            store.setToken(newToken)
                        }
                    }),
                    shareReplay(1),
                    finalize(() => {
                        refreshInFlight$ = null
                    })
                )
            }

            return refreshInFlight$.pipe(
                switchMap((r: any) => {
                    const newToken = r?.accessToken || store.token
                    if (!newToken) {
                        store.clear()
                        return throwError(() => err)
                    }

                    const retryReq = withAuthHeader(
                        req.clone({
                            withCredentials: true,
                            setHeaders: { "x-retried": "1" },
                        }),
                        newToken
                    )

                    return next(retryReq)
                }),
                catchError((refreshErr) => {
                    store.clear()
                    return throwError(() => refreshErr)
                })
            )
        })
    )
}