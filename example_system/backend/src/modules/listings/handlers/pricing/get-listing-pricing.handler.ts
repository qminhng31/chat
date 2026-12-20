import type { Response } from "express"
import { db } from "../../../../config/db"
import { emptyWeekdayPrices, fmt2, WeekdayPrices } from "../../../../lib/pricing"
import { AuthedRequest } from "../../../../lib/auth"

type ManagerPermissionRow = {
    can_set_price: boolean | null
}

type DefaultWeekdayPriceRow = {
    weekday: number
    price: number | string | null
}

type SeasonRuleRow = {
    id: number
    season_code: number | string | null
    name: string | null
    start_day: number
    start_month: number
    end_day: number
    end_month: number
    year_mode: "ONE_YEAR" | "FOREVER" | string
    year: number | string | null
    created_at: string | Date | null
    updated_at: string | Date | null
}

type SeasonWeekdayPriceRow = {
    season_rule_id: number | string
    weekday: number | string
    price: number | string | null
}

function pad2(n: number | string | null | undefined) {
    const num = Number(n ?? 0)
    return String(num).padStart(2, "0")
}

export async function getPricingHandler(req: AuthedRequest, res: Response) {
    const listingId = Number(req.params.listingId || 0)
    if (!listingId) {
        return res.status(400).json({ message: "listingId không hợp lệ" })
    }

    const listing = await db("listings")
        .select("id", "host_user_code")
        .where({ id: listingId })
        .first()

    if (!listing) {
        return res.status(404).json({ message: "Không tìm thấy nhà" })
    }

    const me = req.user
    if (!me) {
        return res.status(401).json({ message: "Bạn chưa đăng nhập" })
    }

    const actorCode = String(me.code || "").trim()
    if (!actorCode) {
        return res.status(401).json({ message: "Bạn chưa đăng nhập" })
    }

    const actor = await db("users")
        .select("role")
        .where({ code: actorCode })
        .first()

    const isAdmin = String(actor?.role || "").toUpperCase() === "ADMIN"
    const isHost = String(listing.host_user_code || "") === actorCode

    let canSetPrice = false

    if (!isAdmin && !isHost) {
        const member = await db("listing_members as lm")
            .select("lm.role")
            .where("lm.listing_id", listingId)
            .andWhere("lm.user_code", actorCode)
            .andWhere("lm.status", "ACTIVE")
            .andWhere("lm.role", "MANAGER")
            .first()

        if (!member) {
            return res.status(403).json({ message: "Bạn không có quyền xem cài đặt giá giá của nhà này" })
        }

        const p = await db("manager_permissions as mp")
            .select("mp.can_set_price")
            .where("mp.listing_id", listingId)
            .andWhere("mp.manager_user_code", actorCode)
            .first() as ManagerPermissionRow | undefined

        canSetPrice = !!(p?.can_set_price ?? 0)

        if (!canSetPrice) {
            return res.status(403).json({ message: "Bạn không có quyền xem giá của nhà này" })
        }
    }

    const defaultRows = await db("listing_default_weekday_prices")
        .select("weekday", "price")
        .where({ listing_id: listingId }) as DefaultWeekdayPriceRow[]

    const defaultWeekdayPrices: WeekdayPrices = emptyWeekdayPrices()

    for (const r of defaultRows) {
        defaultWeekdayPrices[String(r.weekday)] = Number(r.price || 0)
    }

    const seasonRulesRaw = await db("listing_season_price_rules")
        .select(
            "id",
            "season_code",
            "name",
            "start_day",
            "start_month",
            "end_day",
            "end_month",
            "year_mode",
            "year",
            "created_at",
            "updated_at"
        )
        .where({ listing_id: listingId }) as SeasonRuleRow[]

    function seasonSort(a: SeasonRuleRow, b: SeasonRuleRow): number {
        const aMode = String(a.year_mode).toUpperCase()
        const bMode = String(b.year_mode).toUpperCase()

        if (aMode !== bMode) {
            if (aMode === "FOREVER") return -1
            if (bMode === "FOREVER") return 1
        }

        if (aMode === "ONE_YEAR" && bMode === "ONE_YEAR") {
            const ay = Number(a.year ?? 0)
            const by = Number(b.year ?? 0)
            if (ay !== by) return by - ay
        }

        const aKey = a.start_month * 100 + a.start_day
        const bKey = b.start_month * 100 + b.start_day

        return aKey - bKey
    }

    const seasonRules = [...seasonRulesRaw].sort(seasonSort)

    const ids = seasonRules.map((x) => Number(x.id))

    const weekdayRows = ids.length
        ? await db("listing_season_weekday_prices")
            .select("season_rule_id", "weekday", "price")
            .whereIn("season_rule_id", ids) as SeasonWeekdayPriceRow[]
        : []

    const byRule: Record<number, WeekdayPrices> = {}

    for (const rid of ids) {
        byRule[rid] = emptyWeekdayPrices()
    }

    for (const r of weekdayRows) {
        const rid = Number(r.season_rule_id)
        if (!byRule[rid]) {
            byRule[rid] = emptyWeekdayPrices()
        }
        byRule[rid][String(r.weekday)] = Number(r.price || 0)
    }

    const seasons = seasonRules.map((r) => ({
        id: Number(r.id),
        seasonCode: pad2(r.season_code),
        name: String(r.name),
        startDm: `${fmt2(Number(r.start_day))}/${fmt2(Number(r.start_month))}`,
        endDm: `${fmt2(Number(r.end_day))}/${fmt2(Number(r.end_month))}`,
        yearMode: r.year_mode as "ONE_YEAR" | "FOREVER",
        year: r.year == null ? null : Number(r.year),
        weekdayPrices: byRule[Number(r.id)] || emptyWeekdayPrices(),
        createdAt: r.created_at ? String(r.created_at) : undefined,
        updatedAt: r.updated_at ? String(r.updated_at) : undefined,
    }))

    return res.json({
        listingId,
        defaultWeekdayPrices,
        seasons,
    })
}