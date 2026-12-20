import type { Response } from "express"
import { db } from "../../../../config/db"
import { AuthedRequest } from "../../../../lib/auth"
import { writeAudit } from "../../../../lib/audit"

type ManagerPermissionsInput = {
    canManageCalendar?: boolean
    canOverrideConflict?: boolean
    canSetPrice?: boolean
    canManageBookingRequests?: boolean
    canManageHoldRequests?: boolean
    canManageAgents?: boolean
}

type DbPermRow = {
    id: number
    listing_id: number
    manager_user_code: string
    can_set_price: boolean | null
    can_manage_calendar: boolean | null
    can_manage_booking_requests: boolean | null
    can_manage_hold_requests: boolean | null
    can_override_conflict: boolean | null
    can_manage_agents: boolean | null
}

function isPlainObject(x: any) {
    return !!x && typeof x === "object" && !Array.isArray(x)
}

function toBoolOrUndef(v: any): boolean | undefined {
    if (v === undefined) return undefined
    if (typeof v === "boolean") return v
    return undefined
}

function normalizePermissionsPatch(p: any): Partial<DbPermRow> {
    const out: Partial<DbPermRow> = {}

    const canSetPrice = toBoolOrUndef(p?.canSetPrice)
    if (canSetPrice !== undefined) out.can_set_price = canSetPrice

    const canManageCalendar = toBoolOrUndef(p?.canManageCalendar)
    if (canManageCalendar !== undefined) out.can_manage_calendar = canManageCalendar

    const canManageBookingRequests = toBoolOrUndef(p?.canManageBookingRequests)
    if (canManageBookingRequests !== undefined) out.can_manage_booking_requests = canManageBookingRequests

    const canManageHoldRequests = toBoolOrUndef(p?.canManageHoldRequests)
    if (canManageHoldRequests !== undefined) out.can_manage_hold_requests = canManageHoldRequests

    const canOverrideConflict = toBoolOrUndef(p?.canOverrideConflict)
    if (canOverrideConflict !== undefined) out.can_override_conflict = canOverrideConflict

    const canManageAgents = toBoolOrUndef(p?.canManageAgents)
    if (canManageAgents !== undefined) out.can_manage_agents = canManageAgents

    return out
}

function dbRowToDomain(row: any): ManagerPermissionsInput {
    return {
        canSetPrice: !!row?.can_set_price,
        canManageCalendar: !!row?.can_manage_calendar,
        canManageBookingRequests: !!row?.can_manage_booking_requests,
        canManageHoldRequests: !!row?.can_manage_hold_requests,
        canOverrideConflict: !!row?.can_override_conflict,
        canManageAgents: !!row?.can_manage_agents,
    }
}

export async function updateManagerPermissionsHandler(req: AuthedRequest, res: Response) {
    const listingId = Number(req.params.listingId || 0)
    const userCode = String(req.params.userCode || "").trim()

    if (!Number.isFinite(listingId) || listingId <= 0) {
        return res.status(400).json({ message: "ID nhà không hợp lệ" })
    }

    if (!userCode) {
        return res.status(400).json({ message: "userCode không hợp lệ" })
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

    const body = req.body as { permissions?: ManagerPermissionsInput }
    const permissionsPatchInput = body?.permissions

    if (!isPlainObject(permissionsPatchInput)) {
        return res.status(400).json({ message: "permissions là bắt buộc" })
    }

    const patch = normalizePermissionsPatch(permissionsPatchInput)
    const patchKeys = Object.keys(patch)
    if (patchKeys.length === 0) {
        return res.status(400).json({ message: "permissions không có field hợp lệ" })
    }

    try {
        const listing = await db("listings")
            .select("id", "host_user_code")
            .where({ id: listingId })
            .first()

        if (!listing) {
            return res.status(404).json({ message: "Không tìm thấy nhà" })
        }

        const member = await db("listing_members")
            .select("role", "status")
            .where({
                listing_id: listingId,
                user_code: userCode,
                role: "MANAGER",
            })
            .first()

        if (!member) {
            return res.status(404).json({ message: "Không tìm thấy quản lý" })
        }

        const isAdmin = actorRole === "ADMIN"
        const isHost = String(listing.host_user_code || "") === actorCode
        const isPrivileged = isAdmin || isHost
        const actorRoleOnListing = isPrivileged ? (isAdmin ? "ADMIN" : "HOST") : "MANAGER"

        if (!isPrivileged) {
            return res.status(403).json({ message: "Bạn không có quyền sửa quyền cho quản lý" })
        }

        const current = await db("manager_permissions")
            .select(
                "id",
                "can_set_price",
                "can_manage_calendar",
                "can_manage_booking_requests",
                "can_manage_hold_requests",
                "can_override_conflict",
                "can_manage_agents"
            )
            .where({ listing_id: listingId, manager_user_code: userCode })
            .first()

        const baseRow = current || {
            can_set_price: false,
            can_manage_calendar: false,
            can_manage_booking_requests: false,
            can_manage_hold_requests: false,
            can_override_conflict: false,
            can_manage_agents: false,
        }

        const merged = {
            can_set_price: patch.can_set_price ?? !!baseRow.can_set_price,
            can_manage_calendar: patch.can_manage_calendar ?? !!baseRow.can_manage_calendar,
            can_manage_booking_requests: patch.can_manage_booking_requests ?? !!baseRow.can_manage_booking_requests,
            can_manage_hold_requests: patch.can_manage_hold_requests ?? !!baseRow.can_manage_hold_requests,
            can_override_conflict: patch.can_override_conflict ?? !!baseRow.can_override_conflict,
            can_manage_agents: patch.can_manage_agents ?? !!baseRow.can_manage_agents,
        }

        const targetUser = await db("users")
            .select("full_name")
            .where({ code: userCode })
            .first()

        const out = await db.transaction(async (trx) => {
            await trx("manager_permissions")
                .insert({
                    listing_id: listingId,
                    manager_user_code: userCode,
                    can_set_price: merged.can_set_price,
                    can_manage_calendar: merged.can_manage_calendar,
                    can_manage_booking_requests: merged.can_manage_booking_requests,
                    can_manage_hold_requests: merged.can_manage_hold_requests,
                    can_override_conflict: merged.can_override_conflict,
                    can_manage_agents: merged.can_manage_agents,
                })
                .onConflict(["listing_id", "manager_user_code"])
                .merge({
                    can_set_price: merged.can_set_price,
                    can_manage_calendar: merged.can_manage_calendar,
                    can_manage_booking_requests: merged.can_manage_booking_requests,
                    can_manage_hold_requests: merged.can_manage_hold_requests,
                    can_override_conflict: merged.can_override_conflict,
                    can_manage_agents: merged.can_manage_agents,
                    updated_at: trx.fn.now(),
                })

            const permRow = await trx("manager_permissions")
                .select("id")
                .where({ listing_id: listingId, manager_user_code: userCode })
                .first()

            if (!permRow?.id) {
                throw new Error("Không tìm thấy permissions sau khi cập nhật")
            }

            const permId = Number(permRow.id)

            await writeAudit(trx, {
                actorType: "USER",
                actorUserCode: actorCode,
                actorFullName: me.fullName ?? null,
                actorRoleOnListing,
                listingId,
                action: "UPDATE_MANAGER_PERMISSIONS",
                actionLabel: "Cập nhật quyền quản lý",
                entityType: "MANAGER_PERMISSIONS",
                entityId: permId,
                payload: {
                    targetUserCode: userCode,
                    targetFullName: targetUser?.full_name ?? null,
                    permissionsPatch: permissionsPatchInput,
                    permissionsAfter: dbRowToDomain(merged),
                },
            })

            return {
                status: 200 as const,
                body: { message: "Đã cập nhật quyền" },
            }
        })

        return res.status(out.status).json(out.body)
    } catch (err) {
        console.error("[patchManagerPermissionsHandler] error:", err)

        if (res.headersSent) {
            return
        }

        return res.status(500).json({ message: "Lỗi hệ thống" })
    }
}