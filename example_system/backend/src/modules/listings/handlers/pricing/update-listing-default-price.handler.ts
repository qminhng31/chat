import type { Response } from "express"
import { db } from "../../../../config/db"
import { writeAudit } from "../../../../lib/audit"
import { AuthedRequest } from "../../../../lib/auth"

type ManagerPermissionRow = {
    can_set_price: boolean | null
}

function isPlainObject(x: any) {
    return !!x && typeof x === "object" && !Array.isArray(x)
}

function toValidPrice(v: any): number | null {
    const n = Number(v)
    if (!Number.isFinite(n)) return null
    if (n < 0) return null
    return n
}

export async function updateDefaultWeekdayPricesHandler(req: AuthedRequest, res: Response) {
    const listingId = Number(req.params.listingId || 0)
    if (!listingId) {
        return res.status(400).json({ message: "ID nhà không hợp lệ" })
    }

    const me = req.user
    if (!me) {
        return res.status(401).json({ message: "Bạn chưa đăng nhập" })
    }

    const actorCode = String(me.code || "").trim()
    if (!actorCode) {
        return res.status(401).json({ message: "Bạn chưa đăng nhập" })
    }

    const actorRole = String(me.role || "").trim().toUpperCase()

    const body = req.body
    const pricesPatch = body?.prices

    if (!isPlainObject(pricesPatch)) {
        return res.status(400).json({ message: "Trường prices là bắt buộc" })
    }

    const patch: Record<number, number> = {}

    for (const key of Object.keys(pricesPatch)) {
        const weekday = Number(key)

        if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) {
            return res.status(400).json({ message: `Thứ ${key} không hợp lệ` })
        }

        const price = toValidPrice(pricesPatch[key])
        if (price === null) {
            return res.status(400).json({
                message: `Giá của thứ ${key} không hợp lệ`,
            })
        }

        patch[weekday] = price
    }

    if (!Object.keys(patch).length) {
        return res.status(400).json({ message: "Không có dữ liệu hợp lệ để cập nhật" })
    }

    try {
        const listing = await db("listings")
            .select("id", "host_user_code")
            .where({ id: listingId })
            .first()

        if (!listing) {
            return res.status(404).json({ message: "Không tìm thấy nhà" })
        }

        const isAdmin = actorRole === "ADMIN"
        const isHost = String(listing.host_user_code || "") === actorCode
        const isPrivileged = isAdmin || isHost
        const actorRoleOnListing = isPrivileged ? (isAdmin ? "ADMIN" : "HOST") : "MANAGER"

        if (!isPrivileged) {
            const member = await db("listing_members as lm")
                .select("lm.role")
                .where("lm.listing_id", listingId)
                .andWhere("lm.user_code", actorCode)
                .andWhere("lm.status", "ACTIVE")
                .andWhere("lm.role", "MANAGER")
                .first()

            if (!member) {
                return res.status(403).json({
                    message: "Bạn không có quyền chỉnh giá của nhà này",
                })
            }

            const p = await db("manager_permissions as mp")
                .select("mp.can_set_price")
                .where("mp.listing_id", listingId)
                .andWhere("mp.manager_user_code", actorCode)
                .first() as ManagerPermissionRow | undefined

            const canSetPrice = !!(p?.can_set_price ?? false)

            if (!canSetPrice) {
                return res.status(403).json({
                    message: "Bạn không có quyền chỉnh giá của nhà này",
                })
            }
        }

        await db.transaction(async (trx) => {
            const upsertRows = Object.keys(patch).map((weekdayStr) => {
                const weekday = Number(weekdayStr)
                const price = Number(patch[weekday])

                return {
                    listing_id: listingId,
                    weekday,
                    price,
                }
            })

            for (const row of upsertRows) {
                await trx("listing_default_weekday_prices")
                    .insert({
                        listing_id: row.listing_id,
                        weekday: row.weekday,
                        price: row.price,
                    })
                    .onConflict(["listing_id", "weekday"])
                    .merge({
                        price: row.price,
                        updated_at: trx.fn.now(),
                    })
            }

            const rows = await trx("listing_default_weekday_prices")
                .select("weekday", "price")
                .where({ listing_id: listingId })

            const afterMap: Record<string, number> = {}
            for (let d = 1; d <= 7; d++) {
                const row = rows.find((r: any) => Number(r.weekday) === d)
                afterMap[String(d)] = Number(row?.price ?? 0)
            }

            await writeAudit(trx, {
                actorType: "USER",
                actorUserCode: actorCode,
                actorFullName: me.fullName ?? null,
                actorRoleOnListing,
                listingId,
                action: "UPDATE_DEFAULT_WEEKDAY_PRICES",
                actionLabel: "Cập nhật giá mặc định",
                entityType: "LISTING_DEFAULT_WEEKDAY_PRICES",
                entityId: listingId,
                payload: {
                    pricesPatch: patch,
                    pricesAfter: afterMap,
                },
            })
        })

        return res.json({ ok: true })
    } catch (err: any) {
        console.error("[updateDefaultWeekdayPricesHandler] error:", err)

        if (res.headersSent) {
            return
        }

        return res.status(500).json({ message: "Lỗi hệ thống" })
    }
}