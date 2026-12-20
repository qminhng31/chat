import type { Response } from "express"
import { db } from "../../../../config/db"
import { AuthedRequest } from "../../../../lib/auth"
import { parseDm, UpsertSeasonSchema, checkSeasonOverlapOrThrow } from "../../../../lib/pricing"
import { writeAudit } from "../../../../lib/audit"

function pad2(n: number) {
    return String(n).padStart(2, "0")
}

function isPgUniqueViolation(err: any) {
    return String(err?.code || "") === "23505"
}

export async function createSeasonRuleHandler(req: AuthedRequest, res: Response) {
    const listingId = Number(req.params.listingId || 0)
    if (!listingId) {
        return res.status(400).json({ message: "listingId không hợp lệ" })
    }

    const user = req.user
    if (!user) {
        return res.status(401).json({ message: "Bạn chưa đăng nhập" })
    }

    const actorCode = String(user.code || "").trim() || null
    if (!actorCode) {
        return res.status(401).json({ message: "Không xác định được người dùng" })
    }

    const parsed = UpsertSeasonSchema.safeParse(req.body)
    if (!parsed.success) {
        return res.status(400).json({
            message: parsed.error.issues?.[0]?.message || "Body không hợp lệ",
        })
    }

    const body = parsed.data
    const s = parseDm(body.startDm)
    const e = parseDm(body.endDm)

    if (!s) {
        return res.status(400).json({ message: "Ngày tháng bắt đầu không hợp lệ" })
    }

    if (!e) {
        return res.status(400).json({ message: "Ngày tháng kết thúc không hợp lệ" })
    }

    const listing = await db("listings")
        .select("id", "host_user_code")
        .where({ id: listingId })
        .first()

    if (!listing) {
        return res.status(404).json({ message: "Không tìm thấy nhà" })
    }

    const existing = await db("listing_season_price_rules")
        .select(
            "id",
            "name",
            "start_day",
            "start_month",
            "end_day",
            "end_month",
            "year_mode",
            "year"
        )
        .where({ listing_id: listingId })

    try {
        checkSeasonOverlapOrThrow({
            input: {
                name: body.name,
                startDm: body.startDm,
                endDm: body.endDm,
                yearMode: body.yearMode,
                year: body.yearMode === "ONE_YEAR" ? (body.year ?? null) : null,
            },
            existing: existing as any,
        })
    } catch (err: any) {
        return res.status(400).json({
            message: err?.message || "Mùa bị trùng",
        })
    }

    const isAdmin = String(user.role || "").toUpperCase() === "ADMIN"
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

    try {
        const created = await db.transaction(async (trx) => {
            const maxAttempts = 5

            for (let attempt = 1; attempt <= maxAttempts; attempt++) {
                try {
                    const maxRow = await trx("listing_season_price_rules")
                        .where({ listing_id: listingId })
                        .max<{ maxCode: number | string | null }>({ maxCode: "season_code" })
                        .first()

                    const nextCode = Number(maxRow?.maxCode || 0) + 1

                    const [ins] = await trx("listing_season_price_rules").insert(
                        {
                            listing_id: listingId,
                            season_code: nextCode,
                            name: body.name,
                            start_day: s.day,
                            start_month: s.month,
                            end_day: e.day,
                            end_month: e.month,
                            year_mode: body.yearMode,
                            year: body.yearMode === "ONE_YEAR" ? body.year : null,
                        },
                        ["id"]
                    )

                    const seasonId = Number(
                        (ins && typeof ins === "object" && "id" in ins && (ins as any).id) ||
                        0
                    )

                    if (!seasonId) {
                        throw new Error("Không tạo được mùa")
                    }

                    for (let weekday = 1; weekday <= 7; weekday++) {
                        const price = Number(body.weekdayPrices[String(weekday)] || 0)

                        await trx("listing_season_weekday_prices")
                            .insert({
                                season_rule_id: seasonId,
                                weekday,
                                price,
                            })
                            .onConflict(["season_rule_id", "weekday"])
                            .merge({
                                price,
                                updated_at: trx.fn.now(),
                            })
                    }

                    await writeAudit(trx, {
                        actorType: "USER",
                        actorUserCode: actorCode,
                        actorFullName: user.fullName ?? null,
                        actorRoleOnListing,
                        listingId,
                        action: "ADD_SEASON_RULE",
                        actionLabel: "Thêm mùa giá",
                        entityType: "SEASON_PRICE_RULE",
                        entityId: seasonId,
                        payload: {
                            name: body.name,
                            seasonCode: pad2(nextCode),
                            startDm: `${pad2(s.day)}/${pad2(s.month)}`,
                            endDm: `${pad2(e.day)}/${pad2(e.month)}`,
                            yearMode: body.yearMode,
                            year: body.yearMode === "ONE_YEAR" ? body.year : null,
                            weekdayPrices: body.weekdayPrices,
                        },
                    })

                    return {
                        seasonId,
                        seasonCode: nextCode,
                    }
                } catch (err: any) {
                    const constraint = String(err?.constraint || "")

                    const isSeasonCodeConflict =
                        isPgUniqueViolation(err) &&
                        (
                            constraint === "listing_season_price_rules_listing_id_season_code_unique" ||
                            constraint.includes("season_code")
                        )

                    if (isSeasonCodeConflict && attempt < maxAttempts) {
                        continue
                    }

                    throw err
                }
            }

            throw new Error("Không tạo được mã mùa, vui lòng thử lại")
        })

        return res.status(201).json({
            ok: true,
            id: created.seasonId,
            seasonCode: created.seasonCode,
            seasonCodeText: pad2(created.seasonCode),
        })
    } catch (err: any) {
        console.error("[createSeasonRuleHandler] error:", err)

        if (res.headersSent) {
            return
        }

        return res.status(500).json({
            message: err?.message || "Lỗi hệ thống",
        })
    }
}