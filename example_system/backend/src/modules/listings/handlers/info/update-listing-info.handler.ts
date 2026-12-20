import type { Express, Response } from "express"
import { db } from "../../../../config/db"
import type { AuthedRequest } from "../../../../lib/auth"
import { deleteObject, MINIO_BUCKET, uploadToMinio } from "../../../../lib/minio"
import { writeAudit } from "../../../../lib/audit"
import { isValidLink } from "../../../../lib/link"
import { prepareImageUpload } from "../../../../lib/upload"

function toPositiveIntOrNull(v: any): number | null {
    const n = Number(v)
    if (!Number.isFinite(n)) return null
    const i = Math.trunc(n)
    if (i <= 0) return null
    return i
}

function toNonNegativeIntOrNull(v: any): number | null {
    const n = Number(v)
    if (!Number.isFinite(n)) return null
    const i = Math.trunc(n)
    if (i < 0) return null
    return i
}

function toPercentOrNull(v: any): number | null {
    const n = Number(v)
    if (!Number.isFinite(n)) return null
    const i = Math.trunc(n)
    if (i < 0 || i > 100) return null
    return i
}

function pickDefined(obj: Record<string, any>) {
    const out: Record<string, any> = {}
    for (const k of Object.keys(obj)) {
        if (obj[k] !== undefined) out[k] = obj[k]
    }
    return out
}

function truthyFlag(v: any): boolean {
    const s = String(v ?? "").trim().toLowerCase()
    return s === "1" || s === "true" || s === "yes" || s === "on"
}

function toBoolean(v: any): boolean {
    const s = String(v ?? "").trim().toLowerCase()
    return s === "1" || s === "true" || s === "yes" || s === "on"
}

function isValidHm(v: string): boolean {
    return /^([01]\d|2[0-3]):([0-5]\d)$/.test(v)
}

export async function updateListingInfoHandler(req: AuthedRequest, res: Response) {
    const listingId = Number(req.params.listingId || 0)
    if (!Number.isFinite(listingId) || listingId <= 0) {
        return res.status(400).json({ message: "listingId không hợp lệ" })
    }

    const me = req.user
    if (!me) {
        return res.status(401).json({ message: "Thiếu access token" })
    }

    const actorCode = String(me.code || "").trim()
    if (!actorCode) {
        return res.status(401).json({ message: "Không xác định được người dùng" })
    }

    const actorRole = String(me.role || "").trim().toUpperCase()

    let uploadedPrimaryImageKey: string | null = null
    let uploadedPaymentInfoImageKey: string | null = null

    try {
        const listing = await db("listings")
            .select(
                "id",
                "host_user_code",
                "contact_user_code",
                "name",
                "address",
                "location_link",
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
                "payment_info",
                "primary_image_object_key",
                "payment_info_image_object_key",
                "booking_deposit_percent",
                "hold_deposit_percent",
                "default_commission_percent"
            )
            .where({ id: listingId })
            .first()

        if (!listing) {
            return res.status(404).json({ message: "Không tìm thấy nhà" })
        }

        const isAdmin = actorRole === "ADMIN"
        const isHost = actorCode === String(listing.host_user_code || "")
        const allowed = isAdmin || isHost
        const actorRoleOnListing = isAdmin ? "ADMIN" : "HOST"

        if (!allowed) {
            return res.status(403).json({ message: "Bạn không có quyền sửa thông tin nhà" })
        }

        const files = req.files as Record<string, Express.Multer.File[]> | undefined
        const listingImage = files?.["image"]?.[0] ?? null
        const paymentImage = files?.["paymentInfoImage"]?.[0] ?? null

        const body: any = req.body || {}
        const removePaymentImage = truthyFlag(body.removePaymentInfoImage)

        const name = body.name === undefined ? undefined : String(body.name || "").trim()
        if (body.name !== undefined && !name) {
            return res.status(400).json({ message: "Tên nhà không hợp lệ" })
        }

        const address = body.address === undefined ? undefined : String(body.address || "").trim()
        if (body.address !== undefined && !address) {
            return res.status(400).json({ message: "Địa chỉ không hợp lệ" })
        }

        let locationLink: string | null | undefined
        if (body.locationLink !== undefined) {
            const s = String(body.locationLink ?? "").trim()

            if (!s) {
                locationLink = null
            } else {
                if (s.length > 1024) {
                    return res.status(400).json({ message: "Link vị trí quá dài" })
                }

                if (!isValidLink(s)) {
                    return res.status(400).json({ message: "Link vị trí không hợp lệ" })
                }

                locationLink = s
            }
        }

        let contactUserCode: string | undefined
        if (body.contactUserCode !== undefined) {
            const s = String(body.contactUserCode || "").trim()
            if (!s || s.length !== 5) {
                return res.status(400).json({ message: "Mã người liên hệ phải gồm 5 ký tự" })
            }
            contactUserCode = s
        }

        let capacity: number | undefined
        if (body.capacity !== undefined) {
            const c = toPositiveIntOrNull(body.capacity)
            if (!c || c > 100) {
                return res.status(400).json({ message: "Sức chứa phải nằm trong khoảng từ 1 đến 100" })
            }
            capacity = c
        }

        let checkInTime: string | undefined
        if (body.checkInTime !== undefined) {
            const s = String(body.checkInTime || "").trim()
            if (!isValidHm(s)) {
                return res.status(400).json({ message: "Giờ nhận phòng không hợp lệ" })
            }
            checkInTime = s
        }

        let checkOutTime: string | undefined
        if (body.checkOutTime !== undefined) {
            const s = String(body.checkOutTime || "").trim()
            if (!isValidHm(s)) {
                return res.status(400).json({ message: "Giờ trả phòng không hợp lệ" })
            }
            checkOutTime = s
        }

        let minimumNights: number | undefined
        if (body.minimumNights !== undefined) {
            const n = toPositiveIntOrNull(body.minimumNights)
            if (!n || n > 365) {
                return res.status(400).json({ message: "Số đêm tối thiểu phải nằm trong khoảng từ 1 đến 365" })
            }
            minimumNights = n
        }

        let maximumNights: number | undefined
        if (body.maximumNights !== undefined) {
            const n = toPositiveIntOrNull(body.maximumNights)
            if (!n || n > 365) {
                return res.status(400).json({ message: "Số đêm tối đa phải nằm trong khoảng từ 1 đến 365" })
            }
            maximumNights = n
        }

        const nextMinimumNights = minimumNights ?? Number(listing.minimum_nights)
        const nextMaximumNights = maximumNights ?? Number(listing.maximum_nights)
        if (nextMinimumNights > nextMaximumNights) {
            return res.status(400).json({ message: "Số đêm tối thiểu không được lớn hơn số đêm tối đa" })
        }

        let parkingSlotCount: number | undefined
        if (body.parkingSlotCount !== undefined) {
            const n = toNonNegativeIntOrNull(body.parkingSlotCount)
            if (n == null || n > 100) {
                return res.status(400).json({ message: "Số chỗ đỗ xe phải nằm trong khoảng từ 0 đến 100" })
            }
            parkingSlotCount = n
        }

        let bedroomCount: number | undefined
        if (body.bedroomCount !== undefined) {
            const n = toNonNegativeIntOrNull(body.bedroomCount)
            if (n == null || n > 100) {
                return res.status(400).json({ message: "Số phòng ngủ phải nằm trong khoảng từ 0 đến 100" })
            }
            bedroomCount = n
        }

        let bathroomCount: number | undefined
        if (body.bathroomCount !== undefined) {
            const n = toNonNegativeIntOrNull(body.bathroomCount)
            if (n == null || n > 100) {
                return res.status(400).json({ message: "Số nhà vệ sinh phải nằm trong khoảng từ 0 đến 100" })
            }
            bathroomCount = n
        }

        let bedroomConfig: string | null | undefined
        if (body.bedroomConfig !== undefined) {
            const s = String(body.bedroomConfig ?? "").trim()
            bedroomConfig = s ? s : null
        }

        let note: string | null | undefined
        if (body.note !== undefined) {
            const s = String(body.note ?? "").trim()
            note = s ? s : null
        }

        const hasSwimmingPool = body.hasSwimmingPool === undefined ? undefined : toBoolean(body.hasSwimmingPool)
        const hasKitchen = body.hasKitchen === undefined ? undefined : toBoolean(body.hasKitchen)
        const hasKitchenUtensils = body.hasKitchenUtensils === undefined ? undefined : toBoolean(body.hasKitchenUtensils)
        const hasDiningUtensils = body.hasDiningUtensils === undefined ? undefined : toBoolean(body.hasDiningUtensils)
        const hasWashingMachine = body.hasWashingMachine === undefined ? undefined : toBoolean(body.hasWashingMachine)
        const allowsPets = body.allowsPets === undefined ? undefined : toBoolean(body.allowsPets)

        let paymentInfo: string | undefined
        if (body.paymentInfo !== undefined) {
            const pi = String(body.paymentInfo || "").trim()
            if (!pi) {
                return res.status(400).json({ message: "Thông tin thanh toán không hợp lệ" })
            }
            paymentInfo = pi
        }

        let bookingDepositPercent: number | undefined
        if (body.bookingDepositPercent !== undefined) {
            const p = toPercentOrNull(body.bookingDepositPercent)
            if (p == null) {
                return res.status(400).json({ message: "Mức cọc đặt lịch phải nằm trong khoảng từ 0 đến 100" })
            }
            bookingDepositPercent = p
        }

        let holdDepositPercent: number | undefined
        if (body.holdDepositPercent !== undefined) {
            const p = toPercentOrNull(body.holdDepositPercent)
            if (p == null) {
                return res.status(400).json({ message: "Mức cọc giữ lịch phải nằm trong khoảng từ 0 đến 100" })
            }
            holdDepositPercent = p
        }

        let defaultCommissionPercent: number | undefined
        if (body.defaultCommissionPercent !== undefined) {
            const p = toPercentOrNull(body.defaultCommissionPercent)
            if (p == null) {
                return res.status(400).json({ message: "Mức hoa hồng mặc định phải nằm trong khoảng từ 0 đến 100" })
            }
            defaultCommissionPercent = p
        }

        if (contactUserCode !== undefined) {
            const contactUser = await db("users")
                .select("code")
                .where({ code: contactUserCode })
                .first()

            if (!contactUser) {
                return res.status(404).json({ message: `Không tìm thấy người liên hệ với mã ${contactUserCode}` })
            }
        }

        let primaryImageKey: string | null | undefined
        let paymentInfoImageKey: string | null | undefined

        const preparedListingImage = listingImage
            ? await prepareImageUpload(listingImage, "Ảnh đại diện nhà")
            : null

        const preparedPaymentImage =
            !removePaymentImage && paymentImage
                ? await prepareImageUpload(paymentImage, "Ảnh thông tin thanh toán")
                : null

        const newPrimaryImageKey = preparedListingImage
            ? `listings/${listingId}/cover-${Date.now()}.${preparedListingImage.ext}`
            : null

        const newPaymentInfoImageKey = preparedPaymentImage
            ? `listings/${listingId}/payment-${Date.now()}.${preparedPaymentImage.ext}`
            : null

        if (preparedListingImage && newPrimaryImageKey) {
            await uploadToMinio({
                bucket: MINIO_BUCKET,
                key: newPrimaryImageKey,
                buffer: preparedListingImage.buffer,
                contentType: preparedListingImage.contentType,
            })

            uploadedPrimaryImageKey = newPrimaryImageKey
            primaryImageKey = newPrimaryImageKey
        }

        if (removePaymentImage) {
            paymentInfoImageKey = null
        } else if (preparedPaymentImage && newPaymentInfoImageKey) {
            await uploadToMinio({
                bucket: MINIO_BUCKET,
                key: newPaymentInfoImageKey,
                buffer: preparedPaymentImage.buffer,
                contentType: preparedPaymentImage.contentType,
            })

            uploadedPaymentInfoImageKey = newPaymentInfoImageKey
            paymentInfoImageKey = newPaymentInfoImageKey
        }

        const updateData = pickDefined({
            ...(name !== undefined ? { name } : {}),
            ...(address !== undefined ? { address } : {}),
            ...(locationLink !== undefined ? { location_link: locationLink } : {}),
            ...(contactUserCode !== undefined ? { contact_user_code: contactUserCode } : {}),

            ...(capacity !== undefined ? { capacity } : {}),
            ...(checkInTime !== undefined ? { check_in_time: checkInTime } : {}),
            ...(checkOutTime !== undefined ? { check_out_time: checkOutTime } : {}),
            ...(minimumNights !== undefined ? { minimum_nights: minimumNights } : {}),
            ...(maximumNights !== undefined ? { maximum_nights: maximumNights } : {}),
            ...(parkingSlotCount !== undefined ? { parking_slot_count: parkingSlotCount } : {}),
            ...(bedroomCount !== undefined ? { bedroom_count: bedroomCount } : {}),
            ...(bathroomCount !== undefined ? { bathroom_count: bathroomCount } : {}),
            ...(bedroomConfig !== undefined ? { bedroom_config: bedroomConfig } : {}),
            ...(hasSwimmingPool !== undefined ? { has_swimming_pool: hasSwimmingPool } : {}),
            ...(hasKitchen !== undefined ? { has_kitchen: hasKitchen } : {}),
            ...(hasKitchenUtensils !== undefined ? { has_kitchen_utensils: hasKitchenUtensils } : {}),
            ...(hasDiningUtensils !== undefined ? { has_dining_utensils: hasDiningUtensils } : {}),
            ...(hasWashingMachine !== undefined ? { has_washing_machine: hasWashingMachine } : {}),
            ...(allowsPets !== undefined ? { allows_pets: allowsPets } : {}),
            ...(note !== undefined ? { note } : {}),

            ...(paymentInfo !== undefined ? { payment_info: paymentInfo } : {}),
            ...(bookingDepositPercent !== undefined ? { booking_deposit_percent: bookingDepositPercent } : {}),
            ...(holdDepositPercent !== undefined ? { hold_deposit_percent: holdDepositPercent } : {}),
            ...(defaultCommissionPercent !== undefined ? { default_commission_percent: defaultCommissionPercent } : {}),

            ...(primaryImageKey !== undefined ? { primary_image_object_key: primaryImageKey } : {}),
            ...(paymentInfoImageKey !== undefined ? { payment_info_image_object_key: paymentInfoImageKey } : {}),

            updated_at: db.fn.now(),
        })

        const changedKeys = Object.keys(updateData).filter((k) => k !== "updated_at")
        if (!changedKeys.length) {
            if (uploadedPrimaryImageKey) {
                try {
                    await deleteObject({ bucket: MINIO_BUCKET, key: uploadedPrimaryImageKey })
                } catch { }
            }

            if (uploadedPaymentInfoImageKey) {
                try {
                    await deleteObject({ bucket: MINIO_BUCKET, key: uploadedPaymentInfoImageKey })
                } catch { }
            }

            return res.status(400).json({ message: "Không có dữ liệu để cập nhật" })
        }

        const oldPrimaryImageKey = listing.primary_image_object_key
        const oldPaymentInfoImageKey = listing.payment_info_image_object_key

        await db.transaction(async (trx) => {
            await trx("listings")
                .where({ id: listingId })
                .update(updateData)

            await writeAudit(trx, {
                actorType: "USER",
                actorUserCode: actorCode,
                actorFullName: me.fullName ?? null,
                actorRoleOnListing,
                listingId,
                action: "UPDATE_LISTING_INFO",
                actionLabel: "Cập nhật thông tin nhà",
                entityType: "LISTING",
                entityId: listingId,
                payload: pickDefined({
                    listingId,

                    name,
                    address,
                    locationLink,
                    contactUserCode,

                    capacity,
                    checkInTime,
                    checkOutTime,
                    minimumNights,
                    maximumNights,
                    parkingSlotCount,
                    bedroomCount,
                    bathroomCount,
                    bedroomConfig,
                    hasSwimmingPool,
                    hasKitchen,
                    hasKitchenUtensils,
                    hasDiningUtensils,
                    hasWashingMachine,
                    allowsPets,
                    note,

                    paymentInfo,
                    bookingDepositPercent,
                    holdDepositPercent,
                    defaultCommissionPercent,

                    removedPaymentImage: removePaymentImage ? true : undefined,
                    primaryImageObjectKey: typeof primaryImageKey === "string" ? primaryImageKey : undefined,
                    paymentInfoImageObjectKey: typeof paymentInfoImageKey === "string" ? paymentInfoImageKey : undefined,
                }),
            })
        })

        if (primaryImageKey !== undefined) {
            const needDeleteOld =
                !!oldPrimaryImageKey &&
                (primaryImageKey === null || primaryImageKey !== oldPrimaryImageKey)

            if (needDeleteOld) {
                try {
                    await deleteObject({ bucket: MINIO_BUCKET, key: oldPrimaryImageKey })
                } catch { }
            }
        }

        if (paymentInfoImageKey !== undefined) {
            const needDeleteOld =
                !!oldPaymentInfoImageKey &&
                (paymentInfoImageKey === null || paymentInfoImageKey !== oldPaymentInfoImageKey)

            if (needDeleteOld) {
                try {
                    await deleteObject({ bucket: MINIO_BUCKET, key: oldPaymentInfoImageKey })
                } catch { }
            }
        }

        return res.json({ ok: true })
    } catch (err: any) {
        console.error("[updateListingInfoHandler] error:", err)

        if (uploadedPrimaryImageKey) {
            try {
                await deleteObject({ bucket: MINIO_BUCKET, key: uploadedPrimaryImageKey })
            } catch { }
        }

        if (uploadedPaymentInfoImageKey) {
            try {
                await deleteObject({ bucket: MINIO_BUCKET, key: uploadedPaymentInfoImageKey })
            } catch { }
        }

        if (res.headersSent) {
            return
        }

        return res.status(500).json({
            message: err?.message || "Cập nhật thông tin nhà thất bại",
        })
    }
}