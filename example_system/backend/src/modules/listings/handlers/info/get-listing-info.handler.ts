import type { Response } from "express"
import { db } from "../../../../config/db"
import { AuthedRequest } from "../../../../lib/auth"

type ListingRow = {
  id: number
  primary_image_object_key: string | null
  name: string
  address: string | null
  location_link: string | null

  host_user_code: string
  contact_user_code: string

  capacity: number
  check_in_time: string
  check_out_time: string
  minimum_nights: number
  maximum_nights: number

  parking_slot_count: number
  bedroom_count: number
  bathroom_count: number
  bedroom_config: string | null

  has_swimming_pool: boolean
  has_kitchen: boolean
  has_kitchen_utensils: boolean
  has_dining_utensils: boolean
  has_washing_machine: boolean
  allows_pets: boolean
  note: string | null

  payment_type: "AUTO" | "MANUAL"
  payment_info: string | null
  payment_info_image_object_key: string | null
  booking_deposit_percent: number
  hold_deposit_percent: number
  default_commission_percent: number

  status: "ACTIVE" | "DISABLED"
  timezone: string
  created_at: string
  updated_at: string
}

export async function getListingInfoHandler(req: AuthedRequest, res: Response) {
  const listingId = Number(req.params.listingId)
  if (!Number.isFinite(listingId) || listingId <= 0) {
    return res.status(400).json({ message: "ID nhà không hợp lệ" })
  }

  const user = req.user
  if (!user) {
    return res.status(401).json({ message: "Bạn chưa đăng nhập" })
  }

  const actorCode = String(user.code || "").trim()
  if (!actorCode) {
    return res.status(401).json({ message: "Bạn chưa đăng nhập" })
  }

  try {
    const row = await db("listings")
      .select(
        "id",

        "primary_image_object_key",
        "name",
        "address",
        "location_link",

        "host_user_code",
        "contact_user_code",

        "capacity",
        "check_in_time",
        "check_out_time",
        "minimum_nights",
        "maximum_nights",

        "parking_slot_count",
        "bedroom_count",
        "bathroom_count",
        "bedroom_config",

        "has_swimming_pool",
        "has_kitchen",
        "has_kitchen_utensils",
        "has_dining_utensils",
        "has_washing_machine",
        "allows_pets",
        "note",

        "payment_type",
        "payment_info",
        "payment_info_image_object_key",
        "booking_deposit_percent",
        "hold_deposit_percent",
        "default_commission_percent",

        "status",
        "timezone",
        "created_at",
        "updated_at"
      )
      .where({ id: listingId })
      .first() as ListingRow | undefined

    if (!row) {
      return res.status(404).json({ message: "Không tìm thấy nhà" })
    }

    const isAdmin = String(user.role || "").toUpperCase() === "ADMIN"
    const isHost = row.host_user_code === actorCode

    let isMemberAllowed = false

    if (!isAdmin && !isHost) {
      const mem = await db("listing_members")
        .select("role")
        .where({
          listing_id: listingId,
          user_code: actorCode,
          status: "ACTIVE",
        })
        .first()

      const role = String(mem?.role || "").toUpperCase()
      isMemberAllowed = role === "MANAGER" || role === "AGENT"
    }

    if (!isAdmin && !isHost && !isMemberAllowed) {
      return res.status(403).json({ message: "Bạn không có quyền xem thông tin nhà này" })
    }

    return res.json({
      id: row.id,

      primaryImageObjectKey: row.primary_image_object_key,
      name: row.name,
      address: row.address,
      locationLink: row.location_link,

      hostUserCode: row.host_user_code,
      contactUserCode: row.contact_user_code,

      capacity: row.capacity,
      checkInTime: row.check_in_time,
      checkOutTime: row.check_out_time,
      minimumNights: row.minimum_nights,
      maximumNights: row.maximum_nights,

      parkingSlotCount: row.parking_slot_count,
      bedroomCount: row.bedroom_count,
      bathroomCount: row.bathroom_count,
      bedroomConfig: row.bedroom_config,

      hasSwimmingPool: row.has_swimming_pool,
      hasKitchen: row.has_kitchen,
      hasKitchenUtensils: row.has_kitchen_utensils,
      hasDiningUtensils: row.has_dining_utensils,
      hasWashingMachine: row.has_washing_machine,
      allowsPets: row.allows_pets,
      note: row.note,

      paymentType: row.payment_type,
      paymentInfo: row.payment_info,
      paymentInfoImageObjectKey: row.payment_info_image_object_key,
      bookingDepositPercent: row.booking_deposit_percent,
      holdDepositPercent: row.hold_deposit_percent,
      defaultCommissionPercent: row.default_commission_percent,

      timezone: row.timezone,
      status: row.status,

      createdAt: row.created_at,
      updatedAt: row.updated_at,
    })
  } catch (err) {
    console.error("[getListingInfoHandler] error:", err)
    return res.status(500).json({ message: "Lỗi server" })
  }
}