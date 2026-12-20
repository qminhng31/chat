import { inject, Injectable } from "@angular/core"
import { HttpClient, HttpParams } from "@angular/common/http"
import { Observable } from "rxjs"

/** ===== TYPES ===== */
export interface GetListingsRes {
    listings: ListingDto[]
}

export type ListingRequiredRole = "ADMIN" | "HOST" | "MANAGER" | "AGENT"

export type CheckListingAccessRes = {
    ok: boolean
    reason?: "NOT_FOUND" | "NOT_AVAILABLE" | "FORBIDDEN" | "INVALID_ROLE"
    message?: string
    listing?: {
        id: number
        name: string | null
        status: string | null
    }
}

export type Listing = {
    id: number
    name: string | null
    address: string | null
    capacity: number | null
}

export type ListingRole = "MANAGEMENT" | "AGENT"

export interface ListingDto {
    id: number
    name: string | null
    address: string | null
    capacity: number | null
    created_at?: string
    roles: ListingRole[]
}

export type WeekdayPrices = Record<string, number> // "1".."7"

export type SeasonPriceRuleInput = {
    name: string
    startDate: string
    endDate: string
    weekdayPrices: WeekdayPrices
}

export type ManagerPermissions = {
    canManageCalendar?: boolean
    canOverrideConflict?: boolean
    canSetPrice?: boolean
    canManageBookingRequests?: boolean
    canManageHoldRequests?: boolean
    canManageAgents?: boolean
}

export type GetPermissionsRes = {
    permissions: ManagerPermissions
}

export type ManagerInput = {
    code: string
    permissions?: ManagerPermissions
}

export type ListingRow = {
    id: number
    name: string
    address: string
    capacity: number
    hostUserCode?: string | null
    contactUserCode?: string | null
    checkInTime?: string | null
    checkOutTime?: string | null
    minimumNights?: number | null
    maximumNights?: number | null
    parkingSlotCount?: number | null
    bedroomCount?: number | null
    bathroomCount?: number | null
    bedroomConfig?: string | null
    hasSwimmingPool?: boolean | null
    hasKitchen?: boolean | null
    hasKitchenUtensils?: boolean | null
    hasDiningUtensils?: boolean | null
    allowsPets?: boolean | null
    note?: string | null
    paymentType?: string | null
    paymentInfo?: string | null
    bookingDepositPercent?: number | null
    holdDepositPercent?: number | null
    defaultCommissionPercent?: number | null
    status?: string | null
    primaryImageObjectKey?: string | null
    paymentInfoImageObjectKey?: string | null
    createdAt?: string | null
    updatedAt?: string | null
}

export type ListAllListingsRes = {
    items: ListingRow[]
}

export type ActivityDetailLine = {
    level: number
    text: string
}

export type ActivityRow = {
    id?: number | null
    actorUserCode: string
    actorFullName: string
    actorRoleOnListing?: string | null
    action: string
    actionLabel?: string
    detail: string
    createdAt: any
    detailLines?: ActivityDetailLine[]
}

export type ActivitySearchField =
    | "all"
    | "actorCode"
    | "actorName"
    | "action"
    | "detail"

export type GetActivityRes = {
    listingId: number
    page: number
    limit: number
    total: number
    items: ActivityRow[]
}

export type GetActivityParams = {
    page?: number
    limit?: number
    search?: string
    searchField?: ActivitySearchField
    fromDate?: string
    toDate?: string
}

export type MemberRole = "MANAGER" | "AGENT"

export type MemberType = "all" | "manager" | "agent"

export type ListingMember = {
    userCode: string
    role: MemberRole
    status: "ACTIVE" | "INACTIVE"
    permissions?: ManagerPermissions
    createdAt: string
}

export type AddMemberBody = {
    code: string
    role: MemberRole
    permissions?: ManagerPermissions
}

export type UpdateManagerPermissionsBody = {
    permissions: ManagerPermissions
}

export type ListingMemberDto = {
    userCode: string
    role: MemberRole
    status: "ACTIVE" | "INACTIVE"
    createdAt: string
    permissions?: ManagerPermissions
}

export type ListingMembersRes = {
    listingId: number
    keyword?: string
    memberType: MemberType
    page: number
    limit: number
    totalAll: number
    totalManagers: number
    totalAgents: number
    total: number
    totalPages: number
    items: ListingMemberDto[]
}

export type GetMembersParams = {
    page?: number
    limit?: number
    keyword?: string
    memberType?: MemberType
}

/** ===== LISTING DETAIL TYPES ===== */
export type ListingRes = {
    id: number

    primaryImageObjectKey: string | null
    name: string
    address: string | null
    locationLink: string | null

    hostUserCode: string
    contactUserCode: string

    capacity: number
    checkInTime: string
    checkOutTime: string
    minimumNights: number
    maximumNights: number

    parkingSlotCount: number
    bedroomCount: number
    bathroomCount: number
    bedroomConfig: string | null

    hasSwimmingPool: boolean
    hasKitchen: boolean
    hasKitchenUtensils: boolean
    hasDiningUtensils: boolean
    hasWashingMachine: boolean
    allowsPets: boolean
    note: string | null

    paymentType: "AUTO" | "MANUAL" | string
    paymentInfo: string | null
    paymentInfoImageObjectKey: string | null
    bookingDepositPercent: number
    holdDepositPercent: number
    defaultCommissionPercent: number

    status: "ACTIVE" | "DISABLED" | string

    timezone: string
    createdAt: string
    updatedAt: string
}

export type AvailabilityItem = {
    date: string
    available: boolean
}

export type ListingAvailabilityRes = {
    listingId: number
    from: string
    to: string
    items: AvailabilityItem[]
}

export type CalendarItem = {
    date: string
    status:
    | "AVAILABLE"
    | "HOLD"
    | "BOOKED"
    | "BLOCKED"
    | "MAINTENANCE"
    | "UNAVAILABLE"
    | string
    refType: string
    refId: number | null
    price: number
    priceSource: string
    priceSourceCode: number | null
    priceSourceName: string | null
}

export type ListingCalendarRes = {
    listingId: number
    from: string
    to: string
    items: CalendarItem[]
}

/** ===== PRICING TYPES ===== */
export type PricingSeasonRes = {
    id: number
    seasonCode: string
    name: string
    startDm: string
    endDm: string
    yearMode: "ONE_YEAR" | "FOREVER"
    year: number | null
    weekdayPrices: WeekdayPrices
    createdAt?: string
    updatedAt?: string
}

export type PricingRes = {
    listingId: number
    defaultWeekdayPrices: WeekdayPrices
    seasons: PricingSeasonRes[]
}

export type UpsertSeasonBody = {
    name: string
    startDm: string
    endDm: string
    yearMode: "ONE_YEAR" | "FOREVER"
    year: number | null
    weekdayPrices: WeekdayPrices
}

/** ===== SERVICE ===== */
@Injectable({ providedIn: "root" })
export class ListingsService {
    private http = inject(HttpClient)

    getMyListings(): Observable<GetListingsRes> {
        return this.http.get<GetListingsRes>("/api/listings")
    }

    checkAccess(listingId: number, requiredRole: ListingRequiredRole): Observable<CheckListingAccessRes> {
        return this.http.get<CheckListingAccessRes>(`/api/listings/${listingId}/access`, {
            params: {
                role: requiredRole,
            },
        })
    }

    getPermissions(listingId: number) {
        return this.http.get<GetPermissionsRes>(`/api/listings/${listingId}/permissions`)
    }

    /** ===== Activity ===== */

    getActivity(listingId: number, params?: GetActivityParams): Observable<GetActivityRes> {
        let query = new HttpParams()

        if (typeof params?.page === "number") query = query.set("page", String(params.page))
        if (typeof params?.limit === "number") query = query.set("limit", String(params.limit))

        const search = (params?.search || "").trim()
        if (search) query = query.set("search", search)

        const searchField = (params?.searchField || "all").trim()
        if (searchField) query = query.set("searchField", searchField)

        const fromDate = (params?.fromDate || "").trim()
        if (fromDate) query = query.set("fromDate", fromDate)

        const toDate = (params?.toDate || "").trim()
        if (toDate) query = query.set("toDate", toDate)

        return this.http.get<GetActivityRes>(`/api/listings/${listingId}/activity`, { params: query })
    }

    /** ===== Members ===== */

    getMembers(
        listingId: number,
        params?: GetMembersParams
    ): Observable<ListingMembersRes> {
        const keyword = (params?.keyword || "").trim()
        const page = params?.page ?? 1
        const limit = params?.limit ?? 20
        const memberType = params?.memberType ?? "all"

        let query = new HttpParams()
            .set("page", String(page))
            .set("limit", String(limit))
            .set("memberType", memberType)

        if (keyword) {
            query = query.set("keyword", keyword)
        }

        return this.http.get<ListingMembersRes>(
            `/api/listings/${listingId}/members`,
            { params: query }
        )
    }

    addMember(listingId: number, body: AddMemberBody): Observable<any> {
        const requestBody: AddMemberBody = {
            code: (body.code || "").trim(),
            role: body.role,
            permissions: body.permissions ?? undefined,
        }

        return this.http.post(`/api/listings/${listingId}/members`, requestBody)
    }

    removeMember(listingId: number, userCode: string, role: MemberRole): Observable<any> {
        const query = new HttpParams()
            .set("userCode", (userCode || "").trim())
            .set("role", role)

        return this.http.delete(`/api/listings/${listingId}/members`, { params: query })
    }

    updateManagerPermissions(listingId: number, userCode: string, permissions: ManagerPermissions): Observable<any> {
        const code = (userCode || "").trim()
        const requestBody: UpdateManagerPermissionsBody = {
            permissions: permissions ?? {},
        }

        return this.http.patch(`/api/listings/${listingId}/members/${code}/permissions`, requestBody)
    }

    /** ===== Private listing detail ===== */
    getListingInfo(listingId: number): Observable<ListingRes> {
        return this.http.get<ListingRes>(`/api/listings/${listingId}`)
    }

    getListingAvailability(listingId: number, from: string, to: string): Observable<ListingAvailabilityRes> {
        const query = new HttpParams()
            .set("from", from)
            .set("to", to)

        return this.http.get<ListingAvailabilityRes>(`/api/listings/${listingId}/availability`, { params: query })
    }

    getListingCalendar(listingId: number, from: string, to: string): Observable<ListingCalendarRes> {
        const query = new HttpParams()
            .set("from", from)
            .set("to", to)

        return this.http.get<ListingCalendarRes>(`/api/listings/${listingId}/calendar`, { params: query })
    }

    updateListing(listingId: number, form: FormData) {
        return this.http.patch<{ ok: boolean }>(`/api/listings/${listingId}`, form)
    }

    /** ===== Pricing ===== */
    getPricing(listingId: number): Observable<PricingRes> {
        return this.http.get<PricingRes>(`/api/listings/${listingId}/pricing`)
    }

    updateDefaultWeekdayPrices(listingId: number, prices: WeekdayPrices): Observable<any> {
        const requestBody = { prices }
        return this.http.patch(`/api/listings/${listingId}/pricing/default`, requestBody)
    }

    createSeasonRule(listingId: number, body: UpsertSeasonBody): Observable<any> {
        return this.http.post(`/api/listings/${listingId}/pricing/seasons`, body)
    }

    updateSeasonRule(listingId: number, seasonId: number, body: UpsertSeasonBody): Observable<any> {
        return this.http.patch(`/api/listings/${listingId}/pricing/seasons/${seasonId}`, body)
    }

    deleteSeasonRule(listingId: number, seasonId: number): Observable<any> {
        return this.http.delete(`/api/listings/${listingId}/pricing/seasons/${seasonId}`)
    }
}