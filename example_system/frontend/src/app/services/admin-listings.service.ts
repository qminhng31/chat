import { Injectable, inject } from "@angular/core"
import { HttpClient } from "@angular/common/http"
import { Observable } from "rxjs"

/** ===== TYPES ===== */

export type WeekdayPrices = Record<string, number> // "1".."7"

export type SeasonPriceRuleInput = {
  name: string
  startDate: string // YYYY-MM-DD
  endDate: string   // YYYY-MM-DD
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

export type ManagerInput = {
  code: string
  permissions?: ManagerPermissions
}

export type AddListingPayload = {
  /** ===== REQUIRED ===== */
  name: string
  address: string
  locationLink: string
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

  hasSwimmingPool: boolean
  hasKitchen: boolean
  hasKitchenUtensils: boolean
  hasDiningUtensils: boolean
  hasWashingMachine: boolean
  allowsPets: boolean

  paymentType: "AUTO" | "MANUAL"
  paymentInfo: string
  bookingDepositPercent: number
  holdDepositPercent: number
  defaultCommissionPercent: number

  defaultWeekdayPrices: WeekdayPrices
  image: File

  /** ===== OPTIONAL ===== */
  bedroomConfig?: string
  note?: string

  paymentInfoImage?: File | null
}

export type ListingRow = {
  id: number
  name: string
  address: string
  capacity: number
  hostUserCode?: string | null
  contactUserCode?: string | null
  status?: string | null
  primaryImageObjectKey?: string | null
  createdAt?: string | null
}

export type ListAllListingsRes = {
  items: ListingRow[]
}

/** ===== SERVICE ===== */
@Injectable({ providedIn: "root" })
export class AdminListingsService {
  private http = inject(HttpClient)

  addListing(payload: AddListingPayload): Observable<any> {
    const fd = new FormData()

    // ===== REQUIRED =====
    fd.append("name", payload.name)
    fd.append("address", payload.address)
    fd.append("locationLink", payload.locationLink)
    fd.append("hostUserCode", payload.hostUserCode)
    fd.append("contactUserCode", payload.contactUserCode)

    fd.append("capacity", String(payload.capacity))
    fd.append("checkInTime", payload.checkInTime)
    fd.append("checkOutTime", payload.checkOutTime)
    fd.append("minimumNights", String(payload.minimumNights))
    fd.append("maximumNights", String(payload.maximumNights))
    fd.append("parkingSlotCount", String(payload.parkingSlotCount))
    fd.append("bedroomCount", String(payload.bedroomCount))
    fd.append("bathroomCount", String(payload.bathroomCount))

    fd.append("hasSwimmingPool", String(payload.hasSwimmingPool))
    fd.append("hasKitchen", String(payload.hasKitchen))
    fd.append("hasKitchenUtensils", String(payload.hasKitchenUtensils))
    fd.append("hasDiningUtensils", String(payload.hasDiningUtensils))
    fd.append("hasWashingMachine", String(payload.hasWashingMachine))
    fd.append("allowsPets", String(payload.allowsPets))

    fd.append("paymentType", payload.paymentType)
    fd.append("paymentInfo", payload.paymentInfo)
    fd.append("bookingDepositPercent", String(payload.bookingDepositPercent))
    fd.append("holdDepositPercent", String(payload.holdDepositPercent))
    fd.append("defaultCommissionPercent", String(payload.defaultCommissionPercent))

    fd.append("defaultWeekdayPrices", JSON.stringify(payload.defaultWeekdayPrices))
    fd.append("image", payload.image)

    // ===== OPTIONAL =====
    if (payload.bedroomConfig != null) {
      fd.append("bedroomConfig", payload.bedroomConfig)
    }

    if (payload.note != null) {
      fd.append("note", payload.note)
    }

    if (payload.paymentInfoImage) {
      fd.append("paymentInfoImage", payload.paymentInfoImage)
    }

    return this.http.post(`/api/admin/listings`, fd)
  }

  listListings(): Observable<ListAllListingsRes> {
    return this.http.get<ListAllListingsRes>("/api/admin/listings")
  }
}