export const VN_TZ = "Asia/Ho_Chi_Minh"
const DAY_MS = 86400000

function pad2(n: number) {
    return String(n).padStart(2, "0")
}

export function isValidYmd(s: string): boolean {
    return /^\d{4}-\d{2}-\d{2}$/.test(s)
}

/** YYYY-MM-DD -> utcMs tại 00:00Z (date-only, không phụ thuộc timezone máy) */
export function parseYmdUtcMs(ymd: string): number | null {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd)
    if (!m) return null

    const y = Number(m[1])
    const mo = Number(m[2])
    const da = Number(m[3])

    if (mo < 1 || mo > 12) return null
    if (da < 1 || da > 31) return null

    const ms = Date.UTC(y, mo - 1, da)

    // validate ngày tồn tại
    const d = new Date(ms)
    if (d.getUTCFullYear() !== y) return null
    if (d.getUTCMonth() !== mo - 1) return null
    if (d.getUTCDate() !== da) return null

    return ms
}

export function toYmdFromUtcMs(ms: number): string {
    const d = new Date(ms)
    const y = d.getUTCFullYear()
    const m = d.getUTCMonth() + 1
    const da = d.getUTCDate()
    return `${y}-${pad2(m)}-${pad2(da)}`
}

/** cộng ngày cho YYYY-MM-DD (date-only) */
export function addDaysYmd(baseYmd: string, offsetDays: number): string {
    const baseMs = parseYmdUtcMs(baseYmd)
    if (baseMs == null) return baseYmd
    return toYmdFromUtcMs(baseMs + offsetDays * DAY_MS)
}

/** lấy hôm nay theo giờ VN, trả YYYY-MM-DD */
export function vnTodayYmd(now = new Date()): string {
    const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: VN_TZ,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
    }).formatToParts(now)

    const y = parts.find((p) => p.type === "year")?.value ?? "1970"
    const m = parts.find((p) => p.type === "month")?.value ?? "01"
    const d = parts.find((p) => p.type === "day")?.value ?? "01"
    return `${y}-${m}-${d}`
}

export function* daysBetweenInclusive(from: string, to: string): Generator<string> {
    const startMs = parseYmdUtcMs(from)
    const endMs = parseYmdUtcMs(to)
    if (startMs == null || endMs == null) return

    for (let ms = startMs; ms <= endMs; ms += DAY_MS) {
        yield toYmdFromUtcMs(ms)
    }
}

/** Mon=1..Sun=7 cho YYYY-MM-DD */
export function weekdayMon1Sun7(ymd: string): number {
    const ms = parseYmdUtcMs(ymd)
    if (ms == null) return 1
    const js = new Date(ms).getUTCDay() // 0=Sun..6=Sat
    return js === 0 ? 7 : js
}