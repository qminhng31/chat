import type { Response } from "express"
import { db } from "../../../../config/db"
import type { AuthedRequest } from "../../../../lib/auth"

type ListingRow = {
    id: number
    host_user_code: string
}

type MemberType = "all" | "manager" | "agent"
type MemberRole = "MANAGER" | "AGENT"

type MemberRow = {
    role: MemberRole
    status: string
    created_at: string | Date
    code: string
    can_manage_calendar: boolean | null
    can_override_conflict: boolean | null
    can_set_price: boolean | null
    can_manage_booking_requests: boolean | null
    can_manage_hold_requests: boolean | null
    can_manage_agents: boolean | null
}

type CountRow = {
    total: number | string
}

function parseMemberType(value: unknown): MemberType {
    const v = String(value ?? "all").trim().toLowerCase()

    if (v === "manager" || v === "agent" || v === "all") {
        return v
    }

    return "all"
}

export async function getListingMembersHandler(req: AuthedRequest, res: Response) {
    const listingId = Number(req.params.listingId)
    if (!Number.isFinite(listingId) || listingId <= 0) {
        return res.status(400).json({ message: "ID nhà không hợp lệ" })
    }

    const me = req.user
    if (!me) {
        return res.status(401).json({ message: "Thiếu access token" })
    }

    const keywordRaw = String(req.query.keyword ?? "").trim()
    const keyword = keywordRaw.toLowerCase()
    const like = keyword ? `%${keyword}%` : ""

    const memberType = parseMemberType(req.query.memberType)

    const pageRaw = Number(req.query.page)
    const limitRaw = Number(req.query.limit)

    const page = Number.isFinite(pageRaw) && pageRaw > 0
        ? Math.floor(pageRaw)
        : 1

    const limit = Number.isFinite(limitRaw) && limitRaw > 0
        ? Math.min(Math.floor(limitRaw), 100)
        : 10

    const offset = (page - 1) * limit

    try {
        const listing = await db("listings")
            .select("id", "host_user_code")
            .where({ id: listingId })
            .first() as ListingRow | undefined

        if (!listing) {
            return res.status(404).json({ message: "Không tìm thấy nhà" })
        }

        let allowed = me.role === "ADMIN" || me.code === listing.host_user_code

        if (!allowed) {
            const isManager = await db("listing_members")
                .select("role")
                .where({
                    listing_id: listingId,
                    user_code: me.code,
                    role: "MANAGER",
                    status: "ACTIVE",
                })
                .first()

            allowed = !!isManager
        }

        if (!allowed) {
            return res.status(403).json({ message: "Bạn không có quyền xem thành viên của nhà này" })
        }

        const applyKeywordFilter = (qb: any) => {
            if (!keyword) return

            qb.andWhere((q: any) => {
                q.whereRaw("LOWER(u.full_name) LIKE ?", [like])
                    .orWhereRaw("LOWER(u.code) LIKE ?", [like])
                    .orWhereRaw("LOWER(u.email) LIKE ?", [like])
                    .orWhereRaw("LOWER(u.phone) LIKE ?", [like])
                    .orWhereRaw(
                        "LOWER(CASE WHEN u.phone LIKE '+84%' THEN CONCAT('0', SUBSTRING(u.phone, 4)) ELSE u.phone END) LIKE ?",
                        [like]
                    )
            })
        }

        const applyMemberTypeFilter = (qb: any, type: MemberType) => {
            if (type === "manager") {
                qb.andWhere("lm.role", "MANAGER")
                return
            }

            if (type === "agent") {
                qb.andWhere("lm.role", "AGENT")
            }
        }

        const buildBaseMembersQuery = () => {
            const qb = db("listing_members as lm")
                .join("users as u", "u.code", "lm.user_code")
                .leftJoin("manager_permissions as mp", function () {
                    this.on("mp.listing_id", "=", "lm.listing_id")
                        .andOn("mp.manager_user_code", "=", "lm.user_code")
                })
                .where("lm.listing_id", listingId)

            applyKeywordFilter(qb)

            return qb
        }

        const totalAllQ = buildBaseMembersQuery()
            .clone()
            .clearSelect()
            .clearOrder()
            .countDistinct({ total: "lm.id" })
            .first()

        const totalManagersQ = buildBaseMembersQuery()
            .clone()
            .modify((qb: any) => applyMemberTypeFilter(qb, "manager"))
            .clearSelect()
            .clearOrder()
            .countDistinct({ total: "lm.id" })
            .first()

        const totalAgentsQ = buildBaseMembersQuery()
            .clone()
            .modify((qb: any) => applyMemberTypeFilter(qb, "agent"))
            .clearSelect()
            .clearOrder()
            .countDistinct({ total: "lm.id" })
            .first()

        const filteredBaseQ = buildBaseMembersQuery()
        applyMemberTypeFilter(filteredBaseQ, memberType)

        const totalFilteredQ = filteredBaseQ
            .clone()
            .clearSelect()
            .clearOrder()
            .countDistinct({ total: "lm.id" })
            .first()

        const rowsQ = filteredBaseQ
            .clone()
            .select(
                "lm.role",
                "lm.status",
                "lm.created_at",
                "u.code",
                "mp.can_manage_calendar",
                "mp.can_override_conflict",
                "mp.can_set_price",
                "mp.can_manage_booking_requests",
                "mp.can_manage_hold_requests",
                "mp.can_manage_agents"
            )

        if (memberType === "all") {
            rowsQ.orderByRaw(`
        CASE
            WHEN lm.role = 'MANAGER' THEN 0
            WHEN lm.role = 'AGENT' THEN 1
            ELSE 99
        END ASC
    `)
        }

        rowsQ
            .orderBy("lm.created_at", "desc")
            .offset(offset)
            .limit(limit)

        const [
            totalAllRow,
            totalManagersRow,
            totalAgentsRow,
            totalFilteredRow,
            rows,
        ] = await Promise.all([
            totalAllQ as Promise<CountRow | undefined>,
            totalManagersQ as Promise<CountRow | undefined>,
            totalAgentsQ as Promise<CountRow | undefined>,
            totalFilteredQ as Promise<CountRow | undefined>,
            rowsQ as Promise<MemberRow[]>,
        ])

        const totalAll = Number(totalAllRow?.total ?? 0)
        const totalManagers = Number(totalManagersRow?.total ?? 0)
        const totalAgents = Number(totalAgentsRow?.total ?? 0)
        const total = Number(totalFilteredRow?.total ?? 0)
        const totalPages = Math.max(1, Math.ceil(total / limit))

        const items = rows.map((m) => {
            const base = {
                userCode: m.code,
                role: m.role,
                status: m.status,
                createdAt: (
                    m.created_at instanceof Date
                        ? m.created_at
                        : new Date(m.created_at)
                ).toISOString(),
            }

            if (m.role !== "MANAGER") {
                return base
            }

            return {
                ...base,
                permissions: {
                    canManageCalendar: !!m.can_manage_calendar,
                    canOverrideConflict: !!m.can_override_conflict,
                    canSetPrice: !!m.can_set_price,
                    canManageBookingRequests: !!m.can_manage_booking_requests,
                    canManageHoldRequests: !!m.can_manage_hold_requests,
                    canManageAgents: !!m.can_manage_agents,
                },
            }
        })

        return res.json({
            listingId,
            keyword: keywordRaw || undefined,
            memberType,
            page,
            limit,
            totalAll,
            totalManagers,
            totalAgents,
            total,
            totalPages,
            items,
        })
    } catch (err) {
        console.error("[getListingMembersHandler] error:", err)
        return res.status(500).json({ message: "Lỗi server" })
    }
}