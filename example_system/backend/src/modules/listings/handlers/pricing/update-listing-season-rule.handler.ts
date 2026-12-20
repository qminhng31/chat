import type { Response } from "express"
import { db } from "../../../../config/db"
import { fmt2, parseDm, checkSeasonOverlapOrThrow } from "../../../../lib/pricing"
import { writeAudit } from "../../../../lib/audit"
import type { AuthedRequest } from "../../../../lib/auth"

function pad2(n: number) {
    return String(n).padStart(2, "0")
}

function isPlainObject(x: any) {
    return !!x && typeof x === "object" && !Array.isArray(x)
}

function toStrOrUndef(v: any): string | undefined {
    if (v === undefined) return undefined
    if (typeof v !== "string") return undefined
    const s = v.trim()
    return s.length ? s : undefined
}

function toYearModeOrUndef(v: any): "FOREVER" | "ONE_YEAR" | undefined {
    if (v === undefined) return undefined
    const s = String(v || "").toUpperCase()
    if (s === "FOREVER" || s === "ONE_YEAR") return s
    return undefined
}

function toNumberOrUndef(v: any): number | undefined {
    if (v === undefined) return undefined
    const n = Number(v)
    return Number.isFinite(n) ? n : undefined
}

function normalizeWeekdayPricesPatch(x: any): Record<string, number> | null {
    if (x === undefined) return null
    if (!isPlainObject(x)) return null

    const out: Record<string, number> = {}
    for (let d = 1; d <= 7; d++) {
        const k = String(d)
        if (x[k] === undefined) continue

        const n = Number(x[k])
        if (!Number.isFinite(n) || n < 0) {
            return null
        }

        out[k] = n
    }

    return out
}

type SeasonWeekdayRow = {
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
    year_mode: string | null
    year: number | null
}

export async function updateSeasonRuleHandler(req: AuthedRequest, res: Response) {
    const listingId = Number(req.params.listingId || 0)
    const seasonId = Number(req.params.seasonId || 0)

    if (!Number.isFinite(listingId) || listingId <= 0) {
        return res.status(400).json({ message: "listingId không hợp lệ" })
    }

    if (!Number.isFinite(seasonId) || seasonId <= 0) {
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

    if (!isPlainObject(req.body)) {
        return res.status(400).json({ message: "Body không hợp lệ" })
    }

    const namePatch = toStrOrUndef(req.body?.name)
    const startDmPatch = toStrOrUndef(req.body?.startDm)
    const endDmPatch = toStrOrUndef(req.body?.endDm)
    const yearModePatch = toYearModeOrUndef(req.body?.yearMode)
    const yearPatch = toNumberOrUndef(req.body?.year)
    const weekdayPricesPatch = normalizeWeekdayPricesPatch(req.body?.weekdayPrices)

    if (req.body?.weekdayPrices !== undefined && weekdayPricesPatch === null) {
        return res.status(400).json({ message: "weekdayPrices patch không hợp lệ" })
    }

    const patchKeysCount =
        (namePatch !== undefined ? 1 : 0) +
        (startDmPatch !== undefined ? 1 : 0) +
        (endDmPatch !== undefined ? 1 : 0) +
        (yearModePatch !== undefined ? 1 : 0) +
        (yearPatch !== undefined ? 1 : 0) +
        (weekdayPricesPatch ? Object.keys(weekdayPricesPatch).length : 0)

    if (patchKeysCount === 0) {
        return res.status(400).json({ message: "Body patch không có field hợp lệ" })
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
        const isHost = actorCode === String(listing.host_user_code || "")
        const isPrivileged = isAdmin || isHost
        const actorRoleOnListing = isPrivileged ? (isAdmin ? "ADMIN" : "HOST") : "MANAGER"

        if (!isPrivileged) {
            const member = await db("listing_members")
                .select("role", "status")
                .where({
                    listing_id: listingId,
                    user_code: actorCode,
                    role: "MANAGER",
                    status: "ACTIVE",
                })
                .first()

            if (!member) {
                return res.status(403).json({ message: "Bạn không có quyền chỉnh giá của nhà này" })
            }

            const perm = await db("manager_permissions")
                .select("can_set_price")
                .where({
                    listing_id: listingId,
                    manager_user_code: actorCode,
                })
                .first()

            const canSetPrice = !!perm?.can_set_price
            if (!canSetPrice) {
                return res.status(403).json({ message: "Bạn không có quyền chỉnh giá của nhà này" })
            }
        }

        const rule = await db("listing_season_price_rules")
            .select(
                "id",
                "season_code",
                "name",
                "start_day",
                "start_month",
                "end_day",
                "end_month",
                "year_mode",
                "year"
            )
            .where({ id: seasonId, listing_id: listingId })
            .first() as SeasonRuleRow | undefined

        if (!rule) {
            return res.status(404).json({ message: "Mùa không tồn tại" })
        }

        const seasonCode = Number(rule.season_code || 0)

        const currentWeekdayRows = await db("listing_season_weekday_prices")
            .select("weekday", "price")
            .where({ season_rule_id: seasonId }) as SeasonWeekdayRow[]

        const currentWeekdayMap: Record<string, number> = {
            "1": 0,
            "2": 0,
            "3": 0,
            "4": 0,
            "5": 0,
            "6": 0,
            "7": 0,
        }

        for (const r of currentWeekdayRows) {
            const w = String(r.weekday || "")
            const price = Number(r.price || 0)
            if (w && Number.isFinite(price)) {
                currentWeekdayMap[w] = price
            }
        }

        const afterName = namePatch ?? String(rule.name ?? "").trim()
        const afterStartDm = startDmPatch ?? `${fmt2(rule.start_day)}/${fmt2(rule.start_month)}`
        const afterEndDm = endDmPatch ?? `${fmt2(rule.end_day)}/${fmt2(rule.end_month)}`
        const afterYearMode =
            yearModePatch ??
            (String(rule.year_mode || "").toUpperCase() === "ONE_YEAR" ? "ONE_YEAR" : "FOREVER")

        let afterYear: number | null = null

        if (afterYearMode === "ONE_YEAR") {
            const y = yearPatch !== undefined ? yearPatch : rule.year
            const yn = Number(y)

            if (!Number.isFinite(yn)) {
                return res.status(400).json({ message: "year là bắt buộc khi yearMode là ONE_YEAR" })
            }

            afterYear = yn
        } else {
            if (yearPatch !== undefined) {
                return res.status(400).json({ message: "Không thể set year khi yearMode là FOREVER" })
            }
            afterYear = null
        }

        const afterWeekdayMap: Record<string, number> = { ...currentWeekdayMap }
        if (weekdayPricesPatch) {
            for (const [k, v] of Object.entries(weekdayPricesPatch)) {
                afterWeekdayMap[k] = v
            }
        }

        const s = parseDm(afterStartDm)
        const e = parseDm(afterEndDm)

        if (!s) {
            return res.status(400).json({ message: "Ngày tháng bắt đầu không hợp lệ" })
        }

        if (!e) {
            return res.status(400).json({ message: "Ngày tháng kết thúc không hợp lệ" })
        }

        if (!afterName) {
            return res.status(400).json({ message: "Tên mùa không được trống" })
        }

        const existing = await db("listing_season_price_rules")
            .select("id", "name", "start_day", "start_month", "end_day", "end_month", "year_mode", "year")
            .where({ listing_id: listingId })

        try {
            checkSeasonOverlapOrThrow({
                input: {
                    id: seasonId,
                    name: afterName,
                    startDm: afterStartDm,
                    endDm: afterEndDm,
                    yearMode: afterYearMode,
                    year: afterYearMode === "ONE_YEAR" ? afterYear : null,
                },
                existing: existing as any,
                excludeId: seasonId,
            })
        } catch (err: any) {
            return res.status(400).json({ message: err?.message || "Mùa bị trùng" })
        }

        const seasonPatch: Record<string, unknown> = {}
        if (namePatch !== undefined) seasonPatch.name = namePatch
        if (startDmPatch !== undefined) seasonPatch.startDm = startDmPatch
        if (endDmPatch !== undefined) seasonPatch.endDm = endDmPatch
        if (yearModePatch !== undefined) seasonPatch.yearMode = yearModePatch
        if (yearPatch !== undefined) seasonPatch.year = yearPatch
        if (weekdayPricesPatch && Object.keys(weekdayPricesPatch).length) {
            seasonPatch.weekdayPricesPatch = weekdayPricesPatch
        }

        const seasonAfter = {
            name: afterName,
            seasonCode: seasonCode ? pad2(seasonCode) : null,
            startDm: `${fmt2(s.day)}/${fmt2(s.month)}`,
            endDm: `${fmt2(e.day)}/${fmt2(e.month)}`,
            yearMode: afterYearMode,
            year: afterYearMode === "ONE_YEAR" ? afterYear : null,
            weekdayPrices: afterWeekdayMap,
        }

        await db.transaction(async (trx) => {
            const updateObj: Record<string, unknown> = {
                updated_at: trx.fn.now(),
            }

            if (namePatch !== undefined) {
                updateObj.name = afterName
            }

            if (startDmPatch !== undefined) {
                updateObj.start_day = s.day
                updateObj.start_month = s.month
            }

            if (endDmPatch !== undefined) {
                updateObj.end_day = e.day
                updateObj.end_month = e.month
            }

            if (yearModePatch !== undefined) {
                updateObj.year_mode = afterYearMode
                updateObj.year = afterYearMode === "ONE_YEAR" ? afterYear : null
            } else if (yearPatch !== undefined) {
                updateObj.year = afterYear
            }

            if (Object.keys(updateObj).length > 1) {
                await trx("listing_season_price_rules")
                    .where({ id: seasonId, listing_id: listingId })
                    .update(updateObj)
            }

            if (weekdayPricesPatch) {
                for (const k of Object.keys(weekdayPricesPatch)) {
                    const weekday = Number(k)
                    const price = Number(weekdayPricesPatch[k])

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
            }

            await writeAudit(trx, {
                actorType: "USER",
                actorUserCode: actorCode,
                actorFullName: user.fullName ?? null,
                actorRoleOnListing,
                listingId,
                action: "UPDATE_SEASON_RULE",
                actionLabel: "Cập nhật mùa giá",
                entityType: "SEASON_PRICE_RULE",
                entityId: seasonId,
                payload: {
                    seasonPatch,
                    seasonAfter,
                },
            })
        })

        return res.json({ ok: true })
    } catch (err: any) {
        console.error("[updateSeasonRuleHandler] error:", err)

        if (res.headersSent) {
            return
        }

        return res.status(500).json({
            message: err?.message || "Lỗi server",
        })
    }
}