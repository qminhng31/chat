import type { Response } from "express"
import { db } from "../../../../config/db"
import { fmt2 } from "../../../../lib/pricing"
import { writeAudit } from "../../../../lib/audit"
import type { AuthedRequest } from "../../../../lib/auth"

function pad2(n: number | null | undefined) {
    return String(Number(n ?? 0)).padStart(2, "0")
}

export async function deleteSeasonRuleHandler(req: AuthedRequest, res: Response) {
    const listingId = Number(req.params.listingId || 0)
    const seasonId = Number(req.params.seasonId || 0)

    if (!listingId) {
        return res.status(400).json({ message: "listingId không hợp lệ" })
    }

    if (!seasonId) {
        return res.status(400).json({ message: "seasonId không hợp lệ" })
    }

    const user = req.user
    if (!user) {
        return res.status(401).json({ message: "Bạn chưa đăng nhập" })
    }

    const actorCode = String(user.code || "").trim()
    if (!actorCode) {
        return res.status(401).json({ message: "Không xác định được người dùng" })
    }

    const actorRole = String(user.role || "").trim().toUpperCase()

    try {
        const listing = await db("listings")
            .select("id", "host_user_code")
            .where({ id: listingId })
            .first()

        if (!listing) {
            return res.status(404).json({ message: "Không tìm thấy nhà" })
        }

        const rule = await db("listing_season_price_rules")
            .select(
                "id",
                "name",
                "season_code",
                "start_day",
                "start_month",
                "end_day",
                "end_month",
                "year_mode",
                "year"
            )
            .where({ id: seasonId, listing_id: listingId })
            .first()

        if (!rule) {
            return res.status(404).json({ message: "Mùa không tồn tại" })
        }

        const weekdayRows = await db("listing_season_weekday_prices")
            .select("weekday", "price")
            .where({ season_rule_id: seasonId })

        const weekdayPrices: Record<string, number> = {}
        for (let i = 1; i <= 7; i++) {
            weekdayPrices[String(i)] = 0
        }

        for (const r of weekdayRows as Array<{ weekday: number; price: number | string | null }>) {
            weekdayPrices[String(r.weekday)] = Number(r.price || 0)
        }

        const isAdmin = actorRole === "ADMIN"
        const isHost = String(listing.host_user_code || "") === actorCode
        const isPrivileged = isAdmin || isHost
        const actorRoleOnListing = isPrivileged ? (isAdmin ? "ADMIN" : "HOST") : "MANAGER"

        if (!isPrivileged) {
            const perm = await db("manager_permissions")
                .select("can_set_price")
                .where({
                    listing_id: listingId,
                    manager_user_code: actorCode,
                })
                .first()

            const canSetPrice = !!perm?.can_set_price

            if (!canSetPrice) {
                return res.status(403).json({
                    message: "Bạn không có quyền chỉnh giá",
                })
            }
        }

        await db.transaction(async (trx) => {
            await trx("listing_season_price_rules")
                .where({ id: seasonId, listing_id: listingId })
                .del()

            await writeAudit(trx, {
                actorType: "USER",
                actorUserCode: actorCode,
                actorFullName: user.fullName ?? null,
                actorRoleOnListing,
                listingId,
                action: "DELETE_SEASON_RULE",
                actionLabel: "Xóa mùa giá",
                entityType: "SEASON_PRICE_RULE",
                entityId: seasonId,
                payload: {
                    name: rule.name,
                    seasonCode: pad2(rule.season_code),
                    startDm: `${fmt2(rule.start_day)}/${fmt2(rule.start_month)}`,
                    endDm: `${fmt2(rule.end_day)}/${fmt2(rule.end_month)}`,
                    yearMode: rule.year_mode,
                    year: rule.year_mode === "ONE_YEAR" ? rule.year : null,
                    weekdayPrices,
                },
            })
        })

        return res.json({ ok: true })
    } catch (err: any) {
        console.error("[deleteSeasonRuleHandler] error:", err)

        if (res.headersSent) {
            return
        }

        return res.status(500).json({
            message: err?.message || "Lỗi server",
        })
    }
}