import { inject, Injectable } from "@angular/core"
import { HttpClient, HttpParams } from "@angular/common/http"
import { Observable } from "rxjs"

/** ===== REQUEST LIST TYPES ===== */
export type RequestType = "BOOKING" | "DEPOSIT_HOLD"
export type RequestStatus = "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED" | "EXPIRED"

export type RequestItemDto = {
    id: number
    listingId: number
    agentUserCode: string
    agentFullName: string | null
    requestType: RequestType
    dateFrom: string | null
    dateTo: string | null
    guestName: string | null
    guestPhone: string | null
    guestCount: number | null
    totalPrice: number | null
    depositAmount: number | null
    note: string | null
    status: RequestStatus
    reviewedByUserCode: string | null
    reviewerFullName: string | null
    reviewedAt: string | null
    reviewNote: string | null
    createdAt: string | null
    updatedAt: string | null
}

export type GetRequestsQuery = {
    page?: number
    limit?: number
    keyword?: string
    status?: RequestStatus | ""
    requestType?: RequestType | ""
}

export type GetRequestsRes = {
    listingId: number
    page: number
    limit: number
    total: number
    filters: {
        keyword?: string
        status?: RequestStatus
        requestType?: RequestType
    }
    permissions: {
        canViewBookingRequests: boolean
        canViewHoldRequests: boolean
    }
    items: RequestItemDto[]
}

/** ===== SUBMIT TYPES ===== */
export type SubmitBookingPayload = {
    dateFrom: string
    dateTo: string
    guestName: string
    guestPhone: string
    guestCount: number
    totalPrice?: number
    depositPercent?: number
    depositAmount?: number
    note?: string
    confirmPriceChange?: boolean
}

export type SubmitHoldPayload = {
    dateFrom: string
    dateTo: string
    totalPrice?: number
    depositPercent?: number
    depositAmount?: number
    note?: string
    confirmPriceChange?: boolean
}

/** ===== SERVICE ===== */
@Injectable({ providedIn: "root" })
export class RequestsService {
    private http = inject(HttpClient)

    getRequests(
        listingId: number,
        query?: GetRequestsQuery
    ): Observable<GetRequestsRes> {
        let params = new HttpParams()

        if (query?.page != null) {
            params = params.set("page", String(query.page))
        }

        if (query?.limit != null) {
            params = params.set("limit", String(query.limit))
        }

        if (query?.keyword?.trim()) {
            params = params.set("keyword", query.keyword.trim())
        }

        if (query?.status) {
            params = params.set("status", query.status)
        }

        if (query?.requestType) {
            params = params.set("requestType", query.requestType)
        }

        return this.http.get<GetRequestsRes>(
            `/api/requests/${listingId}`,
            { params }
        )
    }

    submitBookingRequest(listingId: number, payload: SubmitBookingPayload): Observable<any> {
        return this.http.post(
            `/api/requests/${listingId}/booking`,
            payload
        )
    }

    submitHoldRequest(listingId: number, payload: SubmitHoldPayload): Observable<any> {
        return this.http.post(
            `/api/requests/${listingId}/hold`,
            payload
        )
    }
}