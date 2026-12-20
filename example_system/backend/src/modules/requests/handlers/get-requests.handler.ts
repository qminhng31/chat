import type { Response } from "express"
import { db } from "../../../config/db"
import type { AuthedRequest } from "../../../lib/auth"

type RequestType = "BOOKING" | "DEPOSIT_HOLD"
type RequestStatus = "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED" | "EXPIRED"

type ManagerPermissionRow = {
    can_manage_booking_requests: boolean | null
    can_manage_hold_requests: boolean | null
}

type RequestRow = {
    id: number
    listing_id: number
    agent_user_code: string
    request_type: RequestType
    date_from: string | Date
    date_to: string | Date
    guest_name: string | null
    guest_phone: string | null
    guest_count: number | null
    total_price: number | null
    deposit_amount: number | null
    note: string | null
    status: RequestStatus
    reviewed_by_user_code: string | null
    reviewed_at: string | Date | null
    review_note: string | null
    created_at: string | Date
    updated_at: string | Date
    agent_full_name: string | null
    reviewer_full_name: string | null
}

function toYmd(value: string | Date | null | undefined): string | null {
    if (!value) return null
    if (typeof value === "string") return value.slice(0, 10)
    return new Date(value).toISOString().slice(0, 10)
}

function toIso(value: string | Date | null | undefined): string | null {
    if (!value) return null
    if (typeof value === "string") {
        const d = new Date(value)
        return Number.isNaN(d.getTime()) ? value : d.toISOString()
    }
    return value.toISOString()
}

export async function getRequestsHandler(req: AuthedRequest, res: Response) {
    const listingId = Number(req.params.listingId || 0)

    if (!Number.isFinite(listingId) || listingId <= 0) {
        return res.status(400).json({ message: "ID nhà không hợp lệ" })
    }

    const me = req.user
    if (!me) {
        return res.status(401).json({ message: "Bạn chưa đăng nhập" })
    }

    const actorCode = String(me.code || "").trim()
    if (!actorCode) {
        return res.status(401).json({ message: "Không xác định được người dùng" })
    }

    const actorRole = String(me.role || "").trim().toUpperCase()

    const page = Math.max(1, Number(req.query.page ?? 1))
    const limit = (() => {
        const n = Number(req.query.limit)
        if (!Number.isFinite(n)) return 20
        return Math.min(100, Math.max(1, Math.floor(n)))
    })()
    const offset = (page - 1) * limit

    const keywordRaw = String(req.query.keyword ?? "").trim()
    const keyword = keywordRaw.toLowerCase()
    const like = keyword ? `%${keyword}%` : ""

    const statusRaw = String(req.query.status ?? "").trim().toUpperCase()
    const status =
        ["PENDING", "APPROVED", "REJECTED", "CANCELLED", "EXPIRED"].includes(statusRaw)
            ? (statusRaw as RequestStatus)
            : null

    const requestTypeRaw = String(req.query.requestType ?? "").trim().toUpperCase()
    const requestType =
        ["BOOKING", "DEPOSIT_HOLD"].includes(requestTypeRaw)
            ? (requestTypeRaw as RequestType)
            : null

    try {
        const listing = await db("listings")
            .select("id", "host_user_code")
            .where({ id: listingId })
            .first()

        if (!listing) {
            return res.status(404).json({ message: "Không tìm thấy nhà" })
        }

        const isAdmin = actorRole === "ADMIN"
        const isHost = String(listing.host_user_code || "") === actorCode

        let canViewBookingRequests = false
        let canViewHoldRequests = false

        if (isAdmin || isHost) {
            canViewBookingRequests = true
            canViewHoldRequests = true
        } else {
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
                return res.status(403).json({ message: "Bạn không có quyền xem requests của nhà này" })
            }

            const perm = await db("manager_permissions")
                .select("can_manage_booking_requests", "can_manage_hold_requests")
                .where({
                    listing_id: listingId,
                    manager_user_code: actorCode,
                })
                .first() as ManagerPermissionRow | undefined

            canViewBookingRequests = !!perm?.can_manage_booking_requests
            canViewHoldRequests = !!perm?.can_manage_hold_requests

            if (!canViewBookingRequests && !canViewHoldRequests) {
                return res.status(403).json({ message: "Bạn không có quyền xem requests của nhà này" })
            }
        }

        if (requestType === "BOOKING" && !canViewBookingRequests) {
            return res.status(403).json({ message: "Bạn không có quyền xem yêu cầu đặt phòng" })
        }

        if (requestType === "DEPOSIT_HOLD" && !canViewHoldRequests) {
            return res.status(403).json({ message: "Bạn không có quyền xem yêu cầu giữ lịch" })
        }

        const baseQuery = db("agent_requests as ar")
            .leftJoin("users as agent", "agent.code", "ar.agent_user_code")
            .leftJoin("users as reviewer", "reviewer.code", "ar.reviewed_by_user_code")
            .where("ar.listing_id", listingId)

        if (!requestType) {
            baseQuery.andWhere((qb) => {
                if (canViewBookingRequests) {
                    qb.orWhere("ar.request_type", "BOOKING")
                }

                if (canViewHoldRequests) {
                    qb.orWhere("ar.request_type", "DEPOSIT_HOLD")
                }
            })
        } else {
            baseQuery.andWhere("ar.request_type", requestType)
        }

        if (status) {
            baseQuery.andWhere("ar.status", status)
        }

        if (keyword) {
            baseQuery.andWhere((qb) => {
                qb.whereRaw("CAST(ar.id AS TEXT) ILIKE ?", [like])
                    .orWhere("ar.agent_user_code", "ilike", like)
                    .orWhere("agent.full_name", "ilike", like)
                    .orWhere("ar.guest_name", "ilike", like)
                    .orWhere("ar.guest_phone", "ilike", like)
                    .orWhere("ar.note", "ilike", like)
                    .orWhere("ar.review_note", "ilike", like)
            })
        }

        const totalRow = await baseQuery
            .clone()
            .count<{ total: string | number }>({ total: "ar.id" })
            .first()

        const total = Number(totalRow?.total ?? 0)

        const rows = await baseQuery
            .clone()
            .select(
                "ar.id",
                "ar.listing_id",
                "ar.agent_user_code",
                "ar.request_type",
                "ar.date_from",
                "ar.date_to",
                "ar.guest_name",
                "ar.guest_phone",
                "ar.guest_count",
                "ar.total_price",
                "ar.deposit_amount",
                "ar.note",
                "ar.status",
                "ar.reviewed_by_user_code",
                "ar.reviewed_at",
                "ar.review_note",
                "ar.created_at",
                "ar.updated_at",
                "agent.full_name as agent_full_name",
                "reviewer.full_name as reviewer_full_name"
            )
            .orderBy("ar.id", "desc")
            .limit(limit)
            .offset(offset) as RequestRow[]

        return res.json({
            listingId,
            page,
            limit,
            total,
            filters: {
                keyword: keywordRaw || undefined,
                status: status || undefined,
                requestType: requestType || undefined,
            },
            permissions: {
                canViewBookingRequests,
                canViewHoldRequests,
            },
            items: rows.map((row) => ({
                id: row.id,
                listingId: row.listing_id,
                agentUserCode: row.agent_user_code,
                agentFullName: row.agent_full_name,
                requestType: row.request_type,
                dateFrom: toYmd(row.date_from),
                dateTo: toYmd(row.date_to),
                guestName: row.guest_name,
                guestPhone: row.guest_phone,
                guestCount: row.guest_count,
                totalPrice: row.total_price == null ? null : Number(row.total_price),
                depositAmount: row.deposit_amount == null ? null : Number(row.deposit_amount),
                note: row.note,
                status: row.status,
                reviewedByUserCode: row.reviewed_by_user_code,
                reviewerFullName: row.reviewer_full_name,
                reviewedAt: toIso(row.reviewed_at),
                reviewNote: row.review_note,
                createdAt: toIso(row.created_at),
                updatedAt: toIso(row.updated_at),
            })),
        })
    } catch (err) {
        console.error("[getListingRequestsHandler] error:", err)
        return res.status(500).json({ message: "Lỗi hệ thống" })
    }
}