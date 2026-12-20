import { z } from "zod"

export type WeekdayPrices = Record<string, number>
export type YearMode = "ONE_YEAR" | "FOREVER"

export type PricingSeasonRes = {
    id: number
    name: string
    startDm: string // DD/MM
    endDm: string   // DD/MM
    yearMode: YearMode
    year: number | null
    weekdayPrices: WeekdayPrices
    createdAt?: string
    updatedAt?: string
}

export type PricingRes = {
    listingId: number
    defaultWeekdayPrices: WeekdayPrices
    seasons: PricingSeasonRes[]
}

export function fmt2(n: number) {
    return String(n).padStart(2, "0")
}

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

function maxDaysInMonth(month: number): number {
    return DAYS_IN_MONTH[month - 1] ?? 31
}

export function parseDm(dm: string): { day: number; month: number } | null {
    const s = String(dm ?? "").trim()

    const m = /^(\d{2})\/(\d{2})$/.exec(s)
    if (!m) return null

    const day = Number(m[1])
    const month = Number(m[2])

    if (!Number.isInteger(day) || !Number.isInteger(month)) return null
    if (month < 1 || month > 12) return null

    const max = maxDaysInMonth(month)
    if (day < 1 || day > max) return null

    return { day, month }
}

export function normalizeDm(dm: string): string {
    const s = String(dm ?? "").trim()
    const m = /^(\d{1,2})\/(\d{1,2})$/.exec(s)
    if (!m) return s

    const dd = fmt2(Number(m[1]))
    const mm = fmt2(Number(m[2]))
    return `${dd}/${mm}`
}

export const DmSchema = z
    .string()
    .transform((s) => normalizeDm(s))
    .refine((s) => parseDm(s) !== null, "Ngày phải có dạng ngày/tháng và hợp lệ")


export const WeekdayPricesSchema = z
    .record(z.string(), z.number().nonnegative())
    .refine((obj) => {
        for (let i = 1; i <= 7; i++) {
            const k = String(i)
            if (!(k in obj)) return false
            if (typeof obj[k] !== "number" || Number.isNaN(obj[k])) return false
        }
        return true
    }, "Giá phải đủ 7 ngày")

export const UpdateDefaultSchema = z.object({
    prices: WeekdayPricesSchema,
})

export const UpsertSeasonSchema = z
    .object({
        name: z.string().trim().min(1, "Tên mùa không được trống"),
        startDm: DmSchema,
        endDm: DmSchema,
        yearMode: z.enum(["ONE_YEAR", "FOREVER"]),
        year: z.number().int().min(2000).max(2100).optional().nullable(),
        weekdayPrices: WeekdayPricesSchema,
    })
    .superRefine((val, ctx) => {
        if (val.yearMode === "ONE_YEAR") {
            if (val.year == null) {
                ctx.addIssue({
                    code: "custom",
                    message: "Năm là bắt buộc khi chọn chế độ Một năm",
                    path: ["year"],
                })
            }
        } else {
            if (val.year != null) {
                ctx.addIssue({
                    code: "custom",
                    message: "Năm phải để trống khi chọn chế độ Mọi năm",
                    path: ["year"],
                })
            }
        }
    })

export function emptyWeekdayPrices(): WeekdayPrices {
    return { "1": 0, "2": 0, "3": 0, "4": 0, "5": 0, "6": 0, "7": 0 }
}

export type SeasonRuleLike = {
    id: number
    name?: string | null
    start_day: number
    start_month: number
    end_day: number
    end_month: number
    year_mode: YearMode
    year: number | null
}

export type SeasonInputLike = {
    id?: number
    name: string
    startDm: string // DD/MM
    endDm: string   // DD/MM
    yearMode: YearMode
    year: number | null
}

export function dmToOrdinal(day: number, month: number): number | null {
    if (!Number.isFinite(day) || !Number.isFinite(month)) return null
    if (month < 1 || month > 12) return null
    const max = DAYS_IN_MONTH[month - 1] ?? 31
    if (day < 1 || day > max) return null

    let ord = 0
    for (let m = 1; m < month; m++) ord += (DAYS_IN_MONTH[m - 1] ?? 31)
    ord += day
    return ord // 1..365
}

function segmentsFromOrdRange(startOrd: number, endOrd: number): Array<[number, number]> {
    if (startOrd <= endOrd) return [[startOrd, endOrd]]
    return [
        [startOrd, 365],
        [1, endOrd],
    ]
}

function segmentsOverlap(a: Array<[number, number]>, b: Array<[number, number]>): boolean {
    for (const [a1, a2] of a) {
        for (const [b1, b2] of b) {
            if (Math.max(a1, b1) <= Math.min(a2, b2)) return true
        }
    }
    return false
}

function parseDmStrictSlash(dm: string): { day: number; month: number } | null {
    const m = /^(\d{2})\/(\d{2})$/.exec(String(dm || "").trim())
    if (!m) return null
    const day = Number(m[1])
    const month = Number(m[2])
    const ord = dmToOrdinal(day, month)
    if (!ord) return null
    return { day, month }
}

export type SeasonOverlapInput = {
    id?: number
    name: string
    startDm: string // DD/MM
    endDm: string   // DD/MM
    yearMode: "ONE_YEAR" | "FOREVER"
    year: number | null
}

export type SeasonOverlapExistingRow = {
    id: number
    name: string | null
    start_day: number
    start_month: number
    end_day: number
    end_month: number
    year_mode: string
    year: number | null
}

type YearSeg = { year: number; seg: [number, number] }

function expandOneYearSegments(year: number, startOrd: number, endOrd: number): YearSeg[] {
    // không bắc cầu: 1 đoạn trong cùng year
    if (startOrd <= endOrd) return [{ year, seg: [startOrd, endOrd] }]

    // bắc cầu: 2 đoạn, đoạn 2 thuộc năm sau
    return [
        { year, seg: [startOrd, 365] },
        { year: year + 1, seg: [1, endOrd] },
    ]
}

export function checkSeasonOverlapOrThrow(args: {
    input: SeasonOverlapInput
    existing: SeasonOverlapExistingRow[]
    excludeId?: number
}) {
    const input = args.input
    const excludeId = Number(args.excludeId || 0) || undefined

    const s = parseDmStrictSlash(input.startDm)
    const e = parseDmStrictSlash(input.endDm)
    if (!s) throw new Error("Ngày bắt đầu không hợp lệ")
    if (!e) throw new Error("Ngày kết thúc không hợp lệ")

    const sOrd = dmToOrdinal(s.day, s.month)!
    const eOrd = dmToOrdinal(e.day, e.month)!
    const iMode = String(input.yearMode || "").toUpperCase()

    const iYear = iMode === "ONE_YEAR" ? Number(input.year ?? 0) : 0
    if (iMode === "ONE_YEAR" && !iYear) throw new Error("Năm là bắt buộc khi chọn Một năm")

    // input segments theo năm (chỉ dùng cho ONE_YEAR)
    const inputYearSegs: YearSeg[] =
        iMode === "ONE_YEAR"
            ? expandOneYearSegments(iYear, sOrd, eOrd)
            : []

    // input segments kiểu FOREVER (không gắn năm)
    const inputForeverSeg = segmentsFromOrdRange(sOrd, eOrd)

    for (const r of args.existing || []) {
        if (!r) continue
        const rid = Number(r.id || 0)
        if (excludeId && rid === excludeId) continue

        const rMode = String(r.year_mode || "").toUpperCase()
        const rYear = rMode === "ONE_YEAR" ? Number(r.year ?? 0) : 0

        const rsOrd = dmToOrdinal(Number(r.start_day), Number(r.start_month))
        const reOrd = dmToOrdinal(Number(r.end_day), Number(r.end_month))
        if (!rsOrd || !reOrd) continue

        // ===== ONE_YEAR vs ONE_YEAR =====
        if (iMode === "ONE_YEAR" && rMode === "ONE_YEAR") {
            if (!rYear) continue

            const rYearSegs = expandOneYearSegments(rYear, rsOrd, reOrd)

            // overlap nếu có năm trùng nhau và segment overlap
            for (const a of inputYearSegs) {
                for (const b of rYearSegs) {
                    if (a.year !== b.year) continue
                    if (segmentsOverlap([a.seg], [b.seg])) {
                        const rName = String(r.name ?? "").trim() || `#${rid}`
                        const msg =
                            `Mùa bị trùng với mùa "${rName}" trong năm ${a.year} ` +
                            `(${fmt2(Number(r.start_day))}/${fmt2(Number(r.start_month))} → ${fmt2(Number(r.end_day))}/${fmt2(Number(r.end_month))})`
                        throw new Error(msg)
                    }
                }
            }

            continue
        }

        // ===== FOREVER vs FOREVER =====
        if (iMode !== "ONE_YEAR" && rMode !== "ONE_YEAR") {
            const rSeg = segmentsFromOrdRange(rsOrd, reOrd)
            if (segmentsOverlap(inputForeverSeg, rSeg)) {
                const rName = String(r.name ?? "").trim() || `#${rid}`
                const msg =
                    `Mùa "Mọi năm" bị trùng với mùa "${rName}" ` +
                    `(${fmt2(Number(r.start_day))}/${fmt2(Number(r.start_month))} → ${fmt2(Number(r.end_day))}/${fmt2(Number(r.end_month))})`
                throw new Error(msg)
            }
            continue
        }

        continue
    }
}