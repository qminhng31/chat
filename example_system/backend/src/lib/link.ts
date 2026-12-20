export function isValidLink(s: string): boolean {
    // chỉ cho http/https
    if (!/^https?:\/\/.+/i.test(s)) return false

    // chặn khoảng trắng ở giữa
    if (/\s/.test(s)) return false

    try {
        const u = new URL(s)
        if (u.protocol !== "http:" && u.protocol !== "https:") return false
        if (!u.hostname) return false
        return true
    } catch {
        return false
    }
}