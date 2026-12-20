import type { Response } from "express"
import { db } from "../../../../config/db"
import type { AuthedRequest } from "../../../../lib/auth"
import {
    addDaysYmd,
    daysBetweenInclusive,
    isValidYmd,
    parseYmdUtcMs,
    vnTodayYmd,
} from "../../../../lib/date-vn"
import { toYmd } from "../../../../lib/calendar"

type AvailabilityItem = {
    date: string
    available: boolean
}

function isAvailableStatus(status: string | null | undefined): boolean {
    const normalizedStatus = String(status || "").toUpperCase()
    return normalizedStatus === "AVAILABLE"
}

export async function getListingAvailabilityHandler(req: AuthedRequest, res: Response) {
    const listingId = Number(req.params.listingId || 0)
    if (!Number.isFinite(listingId) || listingId <= 0) {
        return res.status(400).json({ message: "listingId không hợp lệ" })
    }

    const from = String(req.query.from || "").trim()
    const to = String(req.query.to || "").trim()

    if (!isValidYmd(from) || !isValidYmd(to) || from > to) {
        return res.status(400).json({ message: "from/to không hợp lệ (YYYY-MM-DD) hoặc from > to" })
    }

    if (parseYmdUtcMs(from) == null || parseYmdUtcMs(to) == null) {
        return res.status(400).json({ message: "from/to không hợp lệ (ngày không tồn tại)" })
    }

    const todayYmd = vnTodayYmd()
    const minYmd = addDaysYmd(todayYmd, 1)
    const maxYmd = addDaysYmd(todayYmd, 365)

    if (!minYmd || !maxYmd) {
        return res.status(500).json({ message: "Lỗi hệ thống" })
    }

    if (from < minYmd || to > maxYmd) {
        return res.status(400).json({ message: "Khoảng ngày nằm ngoài giới hạn cho phép" })
    }

    const maxTo = addDaysYmd(from, 399)
    if (!maxTo) {
        return res.status(500).json({ message: "Lỗi hệ thống" })
    }

    if (to > maxTo) {
        return res.status(400).json({ message: "Khoảng ngày quá lớn" })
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
        const listing = await db("listings")
            .select("id", "host_user_code")
            .where({ id: listingId })
            .first()

        if (!listing) {
            return res.status(404).json({ message: "Không tìm thấy nhà" })
        }

        const actor = await db("users")
            .select("role")
            .where({ code: actorCode })
            .first()

        const isAdmin = String(actor?.role || "").toUpperCase() === "ADMIN"
        const isHost = String(listing.host_user_code || "") === actorCode

        let isMemberAllowed = false

        if (!isAdmin && !isHost) {
            const member = await db("listing_members")
                .select("role", "status")
                .where({
                    listing_id: listingId,
                    user_code: actorCode,
                    status: "ACTIVE",
                })
                .first()

            const memberRole = String(member?.role || "").toUpperCase()
            isMemberAllowed = memberRole === "MANAGER" || memberRole === "AGENT"
        }

        if (!isAdmin && !isHost && !isMemberAllowed) {
            return res.status(403).json({ message: "Bạn không có quyền xem availability của nhà này" })
        }

        const inventoryRows = await db("inventory_nights")
            .select("inventory_date", "status")
            .where({ listing_id: listingId })
            .whereBetween("inventory_date", [from, to])
            .orderBy("inventory_date", "asc")

        const rowByDay = new Map<string, { status: string | null }>()
        for (const row of inventoryRows) {
            const inventoryDate = toYmd(row.inventory_date)

            rowByDay.set(inventoryDate, {
                status: row.status ?? null,
            })
        }

        const items: AvailabilityItem[] = []

        for (const inventoryDate of daysBetweenInclusive(from, to)) {
            const row = rowByDay.get(inventoryDate)
            const status = row?.status ?? "UNAVAILABLE"

            items.push({
                date: inventoryDate,
                available: isAvailableStatus(status),
            })
        }

        return res.json({
            listingId,
            from,
            to,
            items,
        })
    } catch (error) {
        console.error("[getListingAvailabilityHandler] error:", error)
        return res.status(500).json({ message: "Lỗi hệ thống" })
    }
}