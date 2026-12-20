import type { Response } from "express"
import { db } from "../../../../config/db"
import { AuthedRequest } from "../../../../lib/auth"
import { getAuditActionLabel } from "../../../../lib/audit"

type AuditRow = {
    actor_user_code: string | null
    actor_full_name: string | null
    actor_role_on_listing: string | null
    action: string
    action_label: string | null
    payload_json: string | null
    created_at: Date | string | null
}

function buildKeywords(input: string): string[] {
    return String(input || "")
        .trim()
        .split(/\s+/)
        .map((t) => t.trim())
        .filter(Boolean)
}

function normalizeSearchText(input: unknown): string {
    return String(input ?? "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/đ/g, "d")
        .replace(/Đ/g, "D")
        .toLowerCase()
        .trim()
        .replace(/\s+/g, " ")
}

function toIsoStringSafe(value: Date | string | null | undefined): string | null {
    if (!value) return null

    if (value instanceof Date) {
        return value.toISOString()
    }

    const d = new Date(value)
    if (Number.isNaN(d.getTime())) return null
    return d.toISOString()
}

export async function getListingActivityLogHandler(req: AuthedRequest, res: Response) {
    const listingId = Number(req.params.listingId)

    if (!Number.isFinite(listingId) || listingId <= 0) {
        return res.status(400).json({ message: "ID nhà không hợp lệ" })
    }

    const user = req.user
    if (!user) {
        return res.status(401).json({ message: "Bạn chưa đăng nhập" })
    }

    const actorCode = String(user.code || "").trim()
    if (!actorCode) {
        return res.status(401).json({ message: "Không xác định được người dùng" })
    }

    const isAdmin = String(user.role || "").toUpperCase() === "ADMIN"

    const page = Math.max(1, Number(req.query.page ?? 1))
    const limit = (() => {
        const n = Number(req.query.limit)
        if (!Number.isFinite(n)) return 20
        return Math.min(100, Math.max(1, Math.floor(n)))
    })()
    const offset = (page - 1) * limit

    const search = String(req.query.search ?? "").trim()
    const searchField = String(req.query.searchField ?? "all").trim()

    const fromDate = String(req.query.fromDate ?? "").trim()
    const toDate = String(req.query.toDate ?? "").trim()

    try {
        const listing = await db("listings")
            .select("id", "host_user_code")
            .where({ id: listingId })
            .first()

        if (!listing) {
            return res.status(404).json({ message: "Không tìm thấy nhà" })
        }

        if (!isAdmin && actorCode !== listing.host_user_code) {
            return res.status(403).json({ message: "Bạn không có quyền xem lịch sử hoạt động" })
        }

        const baseQuery = db("audit_logs as a")
            .where("a.listing_id", listingId)

        if (fromDate) {
            baseQuery.andWhere("a.created_at", ">=", `${fromDate} 00:00:00`)
        }

        if (toDate) {
            baseQuery.andWhere("a.created_at", "<=", `${toDate} 23:59:59`)
        }

        if (search) {
            const keywords = buildKeywords(normalizeSearchText(search))

            if (keywords.length) {
                baseQuery.andWhere((qb) => {
                    for (const kw of keywords) {
                        const like = `%${kw}%`

                        switch (searchField) {
                            case "actorCode": {
                                qb.andWhere("a.actor_user_code_search", "ilike", like)
                                break
                            }

                            case "actorName": {
                                qb.andWhere("a.actor_full_name_search", "ilike", like)
                                break
                            }

                            case "action": {
                                qb.andWhere("a.action_label_search", "ilike", like)
                                break
                            }

                            case "detail": {
                                qb.andWhere("a.detail_search", "ilike", like)
                                break
                            }

                            case "all":
                            default: {
                                qb.andWhere((sub) => {
                                    sub.where("a.actor_user_code_search", "ilike", like)
                                        .orWhere("a.actor_full_name_search", "ilike", like)
                                        .orWhere("a.action_label_search", "ilike", like)
                                        .orWhere("a.detail_search", "ilike", like)
                                })
                                break
                            }
                        }
                    }
                })
            }
        }

        const totalRow = await baseQuery
            .clone()
            .count<{ total: string | number }>({ total: "a.id" })
            .first()

        const total = Number(totalRow?.total ?? 0)

        const rows = await baseQuery
            .clone()
            .select<AuditRow[]>(
                "a.actor_user_code",
                "a.actor_full_name",
                "a.actor_role_on_listing",
                "a.action",
                "a.action_label",
                "a.payload_json",
                "a.created_at"
            )
            .orderBy("a.id", "desc")
            .limit(limit)
            .offset(offset)

        return res.json({
            listingId,
            page,
            limit,
            total,
            items: rows.map((r) => {
                return {
                    actorUserCode: r.actor_user_code || "SYSTEM",
                    actorFullName: r.actor_user_code ? r.actor_full_name || "—" : "Hệ thống",
                    actorRoleOnListing: r.actor_user_code ? r.actor_role_on_listing || null : null,
                    action: r.action,
                    actionLabel: r.action_label || getAuditActionLabel(r.action),
                    detail: r.payload_json ? String(r.payload_json) : "",
                    createdAt: toIsoStringSafe(r.created_at),
                }
            }),
        })
    } catch (err) {
        console.error("[getListingActivityLogHandler] error:", err)
        return res.status(500).json({ message: "Lỗi server" })
    }
}