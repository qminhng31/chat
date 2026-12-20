import type { Express, Response } from "express"
import { AuthedRequest } from "../../../../lib/auth"
import { db } from "../../../../config/db"
import { MINIO_BUCKET, uploadToMinio } from "../../../../lib/minio"
import { writeAudit } from "../../../../lib/audit"
import { ensureInventoryHorizonVN } from "../../../../lib/inventory-days"
import { isValidLink } from "../../../../lib/link"
import { prepareImageUpload } from "../../../../lib/upload"

type WeekdayPrices = Record<string, number> // keys "1".."7"

function parseJsonField<T>(raw: any, fallback: T): T {
    if (raw === undefined || raw === null || raw === "") return fallback
    if (typeof raw !== "string") return raw as T
    try {
        return JSON.parse(raw) as T
    } catch {
        return fallback
    }
}

function requireWeekdayPrices(obj: any, label: string): WeekdayPrices {
    if (!obj || typeof obj !== "object") {
        throw new Error(`${label} là bắt buộc`)
    }

    const out: WeekdayPrices = {}
    for (let d = 1; d <= 7; d++) {
        const raw = obj[String(d)]
        if (raw === undefined || raw === null || raw === "") {
            throw new Error(`${label} phải có giá cho tất cả các ngày trong tuần`)
        }

        const v = Number(raw)
        if (!Number.isFinite(v) || v < 0) {
            throw new Error(`${label} phải là các số >= 0 cho tất cả các ngày trong tuần`)
        }

        out[String(d)] = v
    }

    return out
}

function toPercentOrNull(v: any): number | null {
    const n = Number(v)
    if (!Number.isFinite(n)) return null

    const i = Math.trunc(n)
    if (i < 0 || i > 100) return null

    return i
}

function toIntInRangeOrNull(v: any, min: number, max: number): number | null {
    const n = Number(v)
    if (!Number.isFinite(n)) return null

    const i = Math.trunc(n)
    if (i < min || i > max) return null

    return i
}

function toBoolean(v: any): boolean {
    if (typeof v === "boolean") return v
    const s = String(v ?? "").trim().toLowerCase()
    return s === "true" || s === "1" || s === "on"
}

function isValidTimeHm(value: string): boolean {
    return /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(value)
}

export async function adminAddListingHandler(req: AuthedRequest, res: Response) {
    const user = req.user
    if (!user) {
        return res.status(401).json({ message: "Bạn chưa đăng nhập" })
    }

    const isAdmin = String(user.role || "").trim().toUpperCase() === "ADMIN"
    if (!isAdmin) {
        return res.status(403).json({ message: "Bạn không có quyền thực hiện thao tác này" })
    }

    try {
        const files = req.files as Record<string, Express.Multer.File[]> | undefined
        const listingImage = files?.["image"]?.[0] ?? null
        const paymentImage = files?.["paymentInfoImage"]?.[0] ?? null

        const name = String(req.body.name || "").trim()
        const address = String(req.body.address || "").trim()
        const locationLink = String(req.body.locationLink || "").trim()
        const hostUserCode = String(req.body.hostUserCode || "").trim()
        const contactUserCode = String(req.body.contactUserCode || "").trim()

        const capacity = toIntInRangeOrNull(req.body.capacity, 1, 100)
        const checkInTime = String(req.body.checkInTime || "").trim()
        const checkOutTime = String(req.body.checkOutTime || "").trim()
        const parkingSlotCount = toIntInRangeOrNull(req.body.parkingSlotCount, 0, 100)
        const minimumNights = toIntInRangeOrNull(req.body.minimumNights, 1, 365)
        const maximumNights = toIntInRangeOrNull(req.body.maximumNights, 1, 365)
        const bedroomCount = toIntInRangeOrNull(req.body.bedroomCount, 0, 100)
        const bathroomCount = toIntInRangeOrNull(req.body.bathroomCount, 0, 100)
        const bedroomConfig = String(req.body.bedroomConfig || "").trim()
        const hasSwimmingPool = toBoolean(req.body.hasSwimmingPool)
        const hasKitchen = toBoolean(req.body.hasKitchen)
        const hasKitchenUtensils = toBoolean(req.body.hasKitchenUtensils)
        const hasDiningUtensils = toBoolean(req.body.hasDiningUtensils)
        const hasWashingMachine = toBoolean(req.body.hasWashingMachine)
        const allowsPets = toBoolean(req.body.allowsPets)
        const note = String(req.body.note || "").trim()

        const bookingDepositPercent = toPercentOrNull(req.body.bookingDepositPercent)
        const holdDepositPercent = toPercentOrNull(req.body.holdDepositPercent)
        const defaultCommissionPercent = toPercentOrNull(req.body.defaultCommissionPercent)

        if (!name) {
            return res.status(400).json({ message: "Tên nhà là bắt buộc" })
        }

        if (!address) {
            return res.status(400).json({ message: "Địa chỉ là bắt buộc" })
        }

        if (locationLink) {
            if (locationLink.length > 1024) {
                return res.status(400).json({ message: "Link vị trí quá dài" })
            }

            if (!isValidLink(locationLink)) {
                return res.status(400).json({ message: "Link vị trí không hợp lệ" })
            }
        }

        if (!listingImage) {
            return res.status(400).json({ message: "Ảnh đại diện nhà là bắt buộc" })
        }

        if (!hostUserCode || hostUserCode.length !== 5) {
            return res.status(400).json({ message: "Mã chủ nhà phải gồm 5 ký tự" })
        }

        if (!contactUserCode || contactUserCode.length !== 5) {
            return res.status(400).json({ message: "Mã người liên hệ phải gồm 5 ký tự" })
        }

        if (capacity == null) {
            return res.status(400).json({ message: "Sức chứa phải nằm trong khoảng từ 1 đến 100" })
        }

        if (!checkInTime || !isValidTimeHm(checkInTime)) {
            return res.status(400).json({ message: "Giờ nhận phòng không hợp lệ, phải theo định dạng HH:mm" })
        }

        if (!checkOutTime || !isValidTimeHm(checkOutTime)) {
            return res.status(400).json({ message: "Giờ trả phòng không hợp lệ, phải theo định dạng HH:mm" })
        }

        if (minimumNights == null) {
            return res.status(400).json({ message: "Số đêm tối thiểu phải nằm trong khoảng từ 1 đến 365" })
        }

        if (maximumNights == null) {
            return res.status(400).json({ message: "Số đêm tối đa phải nằm trong khoảng từ 1 đến 365" })
        }

        if (minimumNights > maximumNights) {
            return res.status(400).json({ message: "Số đêm tối thiểu không được lớn hơn số đêm tối đa" })
        }

        if (bedroomCount == null) {
            return res.status(400).json({ message: "Số phòng ngủ phải nằm trong khoảng từ 0 đến 100" })
        }

        if (bathroomCount == null) {
            return res.status(400).json({ message: "Số nhà vệ sinh phải nằm trong khoảng từ 0 đến 100" })
        }

        if (parkingSlotCount == null) {
            return res.status(400).json({ message: "Số chỗ đỗ xe phải nằm trong khoảng từ 0 đến 100" })
        }

        if (bookingDepositPercent == null) {
            return res.status(400).json({ message: "Mức cọc đặt lịch phải nằm trong khoảng từ 0 đến 100" })
        }

        if (holdDepositPercent == null) {
            return res.status(400).json({ message: "Mức cọc giữ lịch phải nằm trong khoảng từ 0 đến 100" })
        }

        if (defaultCommissionPercent == null) {
            return res.status(400).json({ message: "Mức hoa hồng mặc định phải nằm trong khoảng từ 0 đến 100" })
        }

        const preparedListingImage = await prepareImageUpload(listingImage, "Ảnh đại diện nhà")
        const preparedPaymentImage = paymentImage
            ? await prepareImageUpload(paymentImage, "Ảnh thông tin thanh toán")
            : null

        const rawPaymentType = String(req.body.paymentType || "MANUAL").trim().toUpperCase()
        if (!["AUTO", "MANUAL"].includes(rawPaymentType)) {
            return res.status(400).json({
                message: "Kiểu thanh toán không hợp lệ",
            })
        }
        const paymentType = rawPaymentType as "AUTO" | "MANUAL"

        const paymentInfo = String(req.body.paymentInfo || "").trim()
        if (!paymentInfo) {
            return res.status(400).json({ message: "Thông tin thanh toán là bắt buộc" })
        }

        const defaultWeekdayPricesRaw = parseJsonField<any>(req.body.defaultWeekdayPrices, null)
        if (!defaultWeekdayPricesRaw) {
            return res.status(400).json({ message: "Thiếu giá mặc định theo ngày trong tuần" })
        }

        let defaultWeekdayPrices: WeekdayPrices
        try {
            defaultWeekdayPrices = requireWeekdayPrices(defaultWeekdayPricesRaw, "Giá mặc định")
        } catch (e: any) {
            return res.status(400).json({
                message: e?.message || "Giá mặc định không hợp lệ",
            })
        }

        const host = await db("users")
            .select("code")
            .where({ code: hostUserCode })
            .first()

        if (!host) {
            return res.status(404).json({
                message: `Không tìm thấy người dùng với mã ${hostUserCode}`,
            })
        }

        const contactUser = await db("users")
            .select("code")
            .where({ code: contactUserCode })
            .first()

        if (!contactUser) {
            return res.status(404).json({
                message: `Không tìm thấy người dùng với mã ${contactUserCode}`,
            })
        }

        const result = await db.transaction(async (trx) => {
            const insertedRows = await trx("listings")
                .insert({
                    primary_image_object_key: null,
                    name,
                    address,
                    location_link: locationLink || null,
                    host_user_code: hostUserCode,
                    contact_user_code: contactUserCode,
                    capacity,
                    check_in_time: checkInTime,
                    check_out_time: checkOutTime,
                    minimum_nights: minimumNights,
                    maximum_nights: maximumNights,
                    parking_slot_count: parkingSlotCount,
                    bedroom_count: bedroomCount,
                    bathroom_count: bathroomCount,
                    bedroom_config: bedroomConfig || null,
                    has_swimming_pool: hasSwimmingPool,
                    has_kitchen: hasKitchen,
                    has_kitchen_utensils: hasKitchenUtensils,
                    has_dining_utensils: hasDiningUtensils,
                    has_washing_machine: hasWashingMachine,
                    allows_pets: allowsPets,
                    note: note || null,
                    payment_type: paymentType,
                    payment_info: paymentInfo,
                    payment_info_image_object_key: null,
                    booking_deposit_percent: bookingDepositPercent,
                    hold_deposit_percent: holdDepositPercent,
                    default_commission_percent: defaultCommissionPercent,
                    timezone: "Asia/Ho_Chi_Minh",
                    status: "ACTIVE",
                })
                .returning<{ id: number }[]>("id")

            const listingId = Number(insertedRows[0]?.id)

            if (!listingId) {
                throw new Error("Không tạo được nhà")
            }

            await ensureInventoryHorizonVN(trx, { listingId, numberOfDays: 365 })

            let primaryImageKey: string | null = null
            let paymentInfoImageKey: string | null = null

            {
                const key = `listings/${listingId}/cover-${Date.now()}.${preparedListingImage.ext}`

                await uploadToMinio({
                    bucket: MINIO_BUCKET,
                    key,
                    buffer: preparedListingImage.buffer,
                    contentType: preparedListingImage.contentType,
                })

                primaryImageKey = key
            }

            if (preparedPaymentImage) {
                const key = `listings/${listingId}/payment-${Date.now()}.${preparedPaymentImage.ext}`

                await uploadToMinio({
                    bucket: MINIO_BUCKET,
                    key,
                    buffer: preparedPaymentImage.buffer,
                    contentType: preparedPaymentImage.contentType,
                })

                paymentInfoImageKey = key
            }

            if (primaryImageKey || paymentInfoImageKey) {
                await trx("listings")
                    .where({ id: listingId })
                    .update({
                        ...(primaryImageKey ? { primary_image_object_key: primaryImageKey } : {}),
                        ...(paymentInfoImageKey ? { payment_info_image_object_key: paymentInfoImageKey } : {}),
                    })
            }

            const rowsDefault: Array<{
                listing_id: number
                weekday: number
                price: number
            }> = []

            for (let weekday = 1; weekday <= 7; weekday++) {
                rowsDefault.push({
                    listing_id: listingId,
                    weekday,
                    price: Number(defaultWeekdayPrices[String(weekday)]),
                })
            }

            await trx("listing_default_weekday_prices").insert(rowsDefault)

            const auditPaymentType = paymentType === "AUTO" ? "Tự động" : "Thủ công"

            await writeAudit(trx, {
                actorType: "USER",
                actorUserCode: user.code ?? null,
                actorFullName: user.fullName ?? null,
                actorRoleOnListing: "ADMIN",
                listingId,
                action: "ADD_LISTING",
                actionLabel: "Thêm nhà",
                entityType: "LISTING",
                entityId: listingId,
                payload: {
                    name,
                    address,
                    locationLink: locationLink || undefined,
                    hostUserCode,
                    contactUserCode,
                    capacity,
                    checkInTime,
                    checkOutTime,
                    minimumNights,
                    maximumNights,
                    parkingSlotCount,
                    bedroomCount,
                    bathroomCount,
                    bedroomConfig: bedroomConfig || undefined,
                    hasSwimmingPool,
                    hasKitchen,
                    hasKitchenUtensils,
                    hasDiningUtensils,
                    hasWashingMachine,
                    allowsPets,
                    note: note || undefined,
                    paymentType: auditPaymentType,
                    paymentInfo,
                    bookingDepositPercent,
                    holdDepositPercent,
                    defaultCommissionPercent,
                    primaryImageObjectKey: primaryImageKey || undefined,
                    paymentInfoImageObjectKey: paymentInfoImageKey || undefined,
                    defaultWeekdayPrices,
                },
            })

            return { listingId }
        })

        return res.status(201).json({
            message: "Thêm nhà thành công",
            listingId: result.listingId,
        })
    } catch (e: any) {
        console.error("[adminAddListingHandler] error:", e)

        if (res.headersSent) {
            return
        }

        return res.status(500).json({
            message: e?.message || "Thêm nhà thất bại",
        })
    }
}