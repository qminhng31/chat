import { db } from "../config/db"
import { daysBetweenInclusive, isValidYmd, parseYmdUtcMs, weekdayMon1Sun7 } from "./date-vn"
import { dmToOrdinal, fmt2 } from "./pricing"

type DbOrTrx = typeof db

export type InvRow = {
    inventory_date: string | Date
    status: string
    ref_type: string
    ref_id: number | null
}

export type OverrideRow = {
    id: number
    day: string | Date
    price: number
}

export type DefaultWeekdayRow = {
    weekday: number
    price: number
}

export type SeasonRuleRow = {
    id: number
    season_code: number
    name: string | null
    start_day: number
    start_month: number
    end_day: number
    end_month: number
    year_mode: "ONE_YEAR" | "FOREVER" | string
    year: number | null
}

export type SeasonWeekdayRow = {
    season_rule_id: number
    weekday: number
    price: number
}

export type PriceSource = "OVERRIDE" | "SEASON" | "DEFAULT" | "NONE"

export type ListingNightItem = {
    date: string
    status: string
    refType: string
    refId: number | null
    price: number | null
    priceSource: PriceSource
    priceSourceCode: string | null
    priceSourceName: string | null
}

function addDaysYmd(ymd: string, deltaDays: number): string | null {
    const ms = parseYmdUtcMs(ymd)
    if (ms == null) return null

    const d = new Date(ms)
    d.setUTCDate(d.getUTCDate() + deltaDays)

    const y = d.getUTCFullYear()
    const m = fmt2(d.getUTCMonth() + 1)
    const day = fmt2(d.getUTCDate())
    return `${y}-${m}-${day}`
}

function getYearOfYmd(ymd: string): number | null {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd)
    if (!m) return null

    const y = Number(m[1])
    return Number.isFinite(y) ? y : null
}

function getDmOrdinalOfYmd(ymd: string): number | null {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd)
    if (!m) return null

    const day = Number(m[3])
    const month = Number(m[2])
    return dmToOrdinal(day, month)
}

function isDmInSeason(dmOrd: number, startOrd: number, endOrd: number): boolean {
    if (startOrd <= endOrd) return startOrd <= dmOrd && dmOrd <= endOrd
    return dmOrd >= startOrd || dmOrd <= endOrd
}

function ruleAppliesToDay(rule: SeasonRuleRow, ymd: string): boolean {
    const dmOrd = getDmOrdinalOfYmd(ymd)
    if (!dmOrd) return false

    const sOrd = dmToOrdinal(Number(rule.start_day), Number(rule.start_month))
    const eOrd = dmToOrdinal(Number(rule.end_day), Number(rule.end_month))
    if (!sOrd || !eOrd) return false

    const mode = String(rule.year_mode || "").toUpperCase()
    const wraps = sOrd > eOrd

    if (mode === "ONE_YEAR") {
        const y = getYearOfYmd(ymd)
        const ry = Number(rule.year ?? 0)
        if (!y || !ry) return false

        if (!wraps) {
            if (y !== ry) return false
            return sOrd <= dmOrd && dmOrd <= eOrd
        }

        if (y === ry) return dmOrd >= sOrd
        if (y === ry + 1) return dmOrd <= eOrd
        return false
    }

    return isDmInSeason(dmOrd, sOrd, eOrd)
}

function pickSeasonRuleForDay(date: string, rules: SeasonRuleRow[]): SeasonRuleRow | null {
    const oneYear = rules.find(
        (r) => String(r.year_mode || "").toUpperCase() === "ONE_YEAR" && ruleAppliesToDay(r, date)
    )
    if (oneYear) return oneYear

    const forever = rules.find(
        (r) => String(r.year_mode || "").toUpperCase() !== "ONE_YEAR" && ruleAppliesToDay(r, date)
    )
    return forever ?? null
}

function sortRulesForPicking(rules: SeasonRuleRow[]): SeasonRuleRow[] {
    const startOrd = (r: SeasonRuleRow) =>
        dmToOrdinal(Number(r.start_day), Number(r.start_month)) ?? 9999

    const modeRank = (r: SeasonRuleRow) =>
        String(r.year_mode || "").toUpperCase() === "ONE_YEAR" ? 0 : 1

    const yearVal = (r: SeasonRuleRow) => Number(r.year ?? 0)

    return [...rules].sort((a, b) => {
        const ar = modeRank(a)
        const br = modeRank(b)
        if (ar !== br) return ar - br

        if (ar === 0) {
            const ay = yearVal(a)
            const by = yearVal(b)
            if (ay !== by) return by - ay
        }

        const ao = startOrd(a)
        const bo = startOrd(b)
        if (ao !== bo) return ao - bo

        return (b.id ?? 0) - (a.id ?? 0)
    })
}

export function toYmd(value: string | Date): string {
    if (typeof value === "string") {
        return value.slice(0, 10)
    }

    const y = value.getFullYear()
    const m = fmt2(value.getMonth() + 1)
    const d = fmt2(value.getDate())
    return `${y}-${m}-${d}`
}

export function sumListingPricingItems(items: ListingNightItem[]): number {
    return Math.round(
        items.reduce((sum, item) => {
            const p = Number(item.price ?? 0)
            return sum + (Number.isFinite(p) ? p : 0)
        }, 0)
    )
}

export async function getListingNightItemsInclusive(
    dbOrTrx: DbOrTrx,
    listingId: number,
    from: string,
    to: string
): Promise<ListingNightItem[]> {
    if (!Number.isFinite(listingId) || listingId <= 0) {
        throw new Error("listingId không hợp lệ")
    }

    if (!isValidYmd(from) || !isValidYmd(to) || from > to) {
        throw new Error("from/to không hợp lệ")
    }

    if (parseYmdUtcMs(from) == null || parseYmdUtcMs(to) == null) {
        throw new Error("from/to không hợp lệ")
    }

    const invRows = await dbOrTrx("inventory_nights")
        .select("inventory_date", "status", "ref_type", "ref_id")
        .where({ listing_id: listingId })
        .whereBetween("inventory_date", [from, to])

    const ovRows = await dbOrTrx("listing_day_price_overrides")
        .select("id", "day", "price")
        .where({ listing_id: listingId })
        .whereBetween("day", [from, to])

    const defRows = await dbOrTrx("listing_default_weekday_prices")
        .select("weekday", "price")
        .where({ listing_id: listingId })

    const rawRuleRows = await dbOrTrx("listing_season_price_rules")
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
        .where({ listing_id: listingId })

    const ruleRows = sortRulesForPicking(rawRuleRows as SeasonRuleRow[])
    const ruleIds = ruleRows.map((r) => r.id)

    let seasonWeekdayRows: SeasonWeekdayRow[] = []
    if (ruleIds.length > 0) {
        const swRows = await dbOrTrx("listing_season_weekday_prices")
            .select("season_rule_id", "weekday", "price")
            .whereIn("season_rule_id", ruleIds)

        seasonWeekdayRows = swRows as SeasonWeekdayRow[]
    }

    const invByDay = new Map<string, InvRow>()
    for (const r of invRows as InvRow[]) {
        const ymd = toYmd(r.inventory_date)
        invByDay.set(ymd, {
            ...r,
            inventory_date: ymd,
        })
    }

    const overrideByDay = new Map<string, OverrideRow>()
    for (const r of ovRows as OverrideRow[]) {
        const ymd = toYmd(r.day)
        overrideByDay.set(ymd, {
            ...r,
            day: ymd,
        })
    }

    const defaultByWeekday = new Map<number, number>()
    for (const r of defRows as DefaultWeekdayRow[]) {
        defaultByWeekday.set(Number(r.weekday), Number(r.price))
    }

    const seasonPriceByRule = new Map<number, Map<number, number>>()
    for (const r of seasonWeekdayRows) {
        let m = seasonPriceByRule.get(r.season_rule_id)
        if (!m) {
            m = new Map<number, number>()
            seasonPriceByRule.set(r.season_rule_id, m)
        }
        m.set(Number(r.weekday), Number(r.price))
    }

    const items: ListingNightItem[] = []

    for (const date of daysBetweenInclusive(from, to)) {
        const inv = invByDay.get(date)
        const status = inv?.status ?? "UNAVAILABLE"
        const refType = inv?.ref_type ?? "NONE"
        const refId = inv?.ref_id ?? null

        let price: number | null = null
        let priceSource: PriceSource = "NONE"
        let priceSourceCode: string | null = null
        let priceSourceName: string | null = null

        const ov = overrideByDay.get(date)
        if (ov) {
            price = Number(ov.price)
            priceSource = "OVERRIDE"
        } else {
            const wd = weekdayMon1Sun7(date)

            const rule = pickSeasonRuleForDay(date, ruleRows)
            if (rule) {
                const wm = seasonPriceByRule.get(rule.id)
                const sp = wm?.get(wd)
                if (sp !== undefined) {
                    price = Number(sp)
                    priceSource = "SEASON"
                    priceSourceCode =
                        rule.season_code != null ? fmt2(Number(rule.season_code)) : null
                    priceSourceName = rule.name
                }
            }

            if (price === null) {
                const dp = defaultByWeekday.get(wd)
                if (dp !== undefined) {
                    price = Number(dp)
                    priceSource = "DEFAULT"
                }
            }
        }

        items.push({
            date,
            status,
            refType,
            refId,
            price,
            priceSource,
            priceSourceCode,
            priceSourceName,
        })
    }

    return items
}

export async function getListingNightItemsExclusive(
    dbOrTrx: DbOrTrx,
    listingId: number,
    dateFrom: string,
    dateTo: string
): Promise<ListingNightItem[]> {
    if (!isValidYmd(dateFrom) || !isValidYmd(dateTo) || dateFrom >= dateTo) {
        throw new Error("Khoảng ngày không hợp lệ")
    }

    const toInclusive = addDaysYmd(dateTo, -1)
    if (!toInclusive) {
        throw new Error("Khoảng ngày không hợp lệ")
    }

    return getListingNightItemsInclusive(dbOrTrx, listingId, dateFrom, toInclusive)
}