import type { Response } from "express"
import { db } from "../../../../config/db"
import type { AuthedRequest } from "../../../../lib/auth"

type PermRow = {
    can_manage_calendar: boolean | null
    can_override_conflict: boolean | null
    can_set_price: boolean | null
    can_manage_booking_requests: boolean | null
    can_manage_hold_requests: boolean | null
    can_manage_agents: boolean | null
}

export async function getManagerPermissionsHandler(req: AuthedRequest, res: Response) {
    const listingId = Number(req.params.listingId)
    if (!Number.isFinite(listingId) || listingId <= 0) {
        return res.status(400).json({ message: "ID nhà không hợp lệ" })
    }

    const me = req.user
    if (!me) {
        return res.status(401).json({ message: "Thiếu access token" })
    }

    try {
        const member = await db("listing_members as lm")
            .select("lm.role")
            .where("lm.listing_id", listingId)
            .andWhere("lm.user_code", me.code)
            .andWhere("lm.status", "ACTIVE")
            .andWhere("lm.role", "MANAGER")
            .first()

        if (!member) {
            return res.status(403).json({ message: "Bạn không phải quản lý của nhà này" })
        }

        const p = await db("manager_permissions as mp")
            .select(
                "mp.can_manage_calendar",
                "mp.can_override_conflict",
                "mp.can_set_price",
                "mp.can_manage_booking_requests",
                "mp.can_manage_hold_requests",
                "mp.can_manage_agents"
            )
            .where("mp.listing_id", listingId)
            .andWhere("mp.manager_user_code", me.code)
            .first() as PermRow | undefined

        const permissions = {
            canManageCalendar: !!(p?.can_manage_calendar ?? 0),
            canOverrideConflict: !!(p?.can_override_conflict ?? 0),
            canSetPrice: !!(p?.can_set_price ?? 0),
            canManageBookingRequests: !!(p?.can_manage_booking_requests ?? 0),
            canManageHoldRequests: !!(p?.can_manage_hold_requests ?? 0),
            canManageAgents: !!(p?.can_manage_agents ?? 0),
        }

        return res.json({ permissions })
    } catch (err) {
        console.error("[getListingPermissionsHandler] error:", err)
        return res.status(500).json({ message: "Lỗi server" })
    }
}