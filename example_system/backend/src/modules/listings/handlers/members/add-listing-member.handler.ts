import type { Response } from "express"
import { db } from "../../../../config/db"
import { AuthedRequest } from "../../../../lib/auth"
import { writeAudit } from "../../../../lib/audit"

type Role = "MANAGER" | "AGENT"

type ManagerPermissionsInput = {
    canManageCalendar?: boolean
    canOverrideConflict?: boolean
    canSetPrice?: boolean
    canManageBookingRequests?: boolean
    canManageHoldRequests?: boolean
    canManageAgents?: boolean
}

function normalizeManagerPermissions(p?: ManagerPermissionsInput) {
    return {
        can_set_price: !!p?.canSetPrice,
        can_manage_calendar: !!p?.canManageCalendar,
        can_manage_booking_requests: !!p?.canManageBookingRequests,
        can_manage_hold_requests: !!p?.canManageHoldRequests,
        can_override_conflict: !!p?.canOverrideConflict,
        can_manage_agents: !!p?.canManageAgents,
    }
}

export async function addListingMemberHandler(req: AuthedRequest, res: Response) {
    const listingId = Number(req.params.listingId || 0)
    if (!listingId) {
        return res.status(400).json({ message: "listingId không hợp lệ" })
    }

    const body = req.body as {
        code?: string
        role?: Role | string
        permissions?: ManagerPermissionsInput
    }

    const code = String(body.code || "").trim()
    if (!code) {
        return res.status(400).json({ message: "Mã người dùng không được trống" })
    }

    const roleRaw = String(body.role || "").trim().toUpperCase()
    const role: Role | null =
        roleRaw === "MANAGER" || roleRaw === "AGENT" ? (roleRaw as Role) : null

    if (!role) {
        return res.status(400).json({
            message: "Role của người dùng cần thêm không hợp lệ",
        })
    }

    const user = req.user
    if (!user) {
        return res.status(401).json({ message: "Bạn chưa đăng nhập" })
    }

    const actorCode = String(user.code || "").trim()
    if (!actorCode) {
        return res.status(401).json({ message: "Không xác định được người dùng cần thêm" })
    }

    const isAdmin = String(user.role || "").trim().toUpperCase() === "ADMIN"

    try {
        const listing = await db("listings")
            .select("id", "host_user_code")
            .where({ id: listingId })
            .first()

        if (!listing) {
            return res.status(404).json({ message: "Không tìm thấy nhà" })
        }

        const isHost = String(listing.host_user_code || "") === actorCode
        const isPrivileged = isAdmin || isHost
        const actorRoleOnListing = isPrivileged ? (isAdmin ? "ADMIN" : "HOST") : "MANAGER"

        let canManageAgents = false

        if (!isPrivileged) {
            const actorPerm = await db("manager_permissions")
                .select("can_manage_agents")
                .where({
                    listing_id: listingId,
                    manager_user_code: actorCode,
                })
                .first()

            canManageAgents = !!actorPerm?.can_manage_agents
        }

        if (role === "MANAGER" && !isPrivileged) {
            return res.status(403).json({ message: "Bạn không có quyền thêm quản lý" })
        }

        if (role === "AGENT" && !isPrivileged && !canManageAgents) {
            return res.status(403).json({ message: "Bạn không có quyền thêm môi giới" })
        }

        if (role === "MANAGER" && code === String(listing.host_user_code || "")) {
            return res.status(400).json({
                message: "Không thể thêm chủ nhà làm quản lý",
            })
        }

        if (role === "AGENT" && code === String(listing.host_user_code || "")) {
            return res.status(400).json({
                message: "Không thể thêm chủ nhà làm môi giới",
            })
        }

        const targetUser = await db("users")
            .select("code", "full_name")
            .where({ code })
            .first()

        if (!targetUser) {
            return res.status(404).json({
                message: `Không tìm thấy người dùng với mã ${code}`,
            })
        }

        const out = await db.transaction(async (trx) => {
            await trx("listing_members")
                .insert({
                    listing_id: listingId,
                    user_code: code,
                    role,
                    status: "ACTIVE",
                })
                .onConflict(["listing_id", "user_code", "role"])
                .merge({
                    status: "ACTIVE",
                })

            if (role === "MANAGER") {
                const p = normalizeManagerPermissions(body.permissions)

                await trx("manager_permissions")
                    .insert({
                        listing_id: listingId,
                        manager_user_code: code,
                        can_set_price: p.can_set_price,
                        can_manage_calendar: p.can_manage_calendar,
                        can_manage_booking_requests: p.can_manage_booking_requests,
                        can_manage_hold_requests: p.can_manage_hold_requests,
                        can_override_conflict: p.can_override_conflict,
                        can_manage_agents: p.can_manage_agents,
                    })
                    .onConflict(["listing_id", "manager_user_code"])
                    .merge({
                        can_set_price: p.can_set_price,
                        can_manage_calendar: p.can_manage_calendar,
                        can_manage_booking_requests: p.can_manage_booking_requests,
                        can_manage_hold_requests: p.can_manage_hold_requests,
                        can_override_conflict: p.can_override_conflict,
                        can_manage_agents: p.can_manage_agents,
                        updated_at: trx.fn.now(),
                    })
            }

            const memberRow = await trx("listing_members")
                .select("id")
                .where({
                    listing_id: listingId,
                    user_code: code,
                    role,
                })
                .first()

            if (!memberRow?.id) {
                throw new Error("Không tìm thấy listing_member sau khi insert")
            }

            const memberId = Number(memberRow.id)

            const action = role === "MANAGER" ? "ADD_LISTING_MANAGER" : "ADD_LISTING_AGENT"
            const actionLabel = role === "MANAGER" ? "Thêm quản lý" : "Thêm môi giới"

            await writeAudit(trx, {
                actorType: "USER",
                actorUserCode: actorCode,
                actorFullName: user.fullName ?? null,
                actorRoleOnListing,
                listingId,
                action,
                actionLabel,
                entityType: "LISTING_MEMBER",
                entityId: memberId,
                payload: {
                    targetUserCode: code,
                    targetFullName: targetUser.full_name ?? null,
                    permissions: role === "MANAGER" ? (body.permissions ?? {}) : null,
                },
            })

            return {
                status: 201 as const,
                body: { message: "Đã thêm thành viên" },
            }
        })

        return res.status(out.status).json(out.body)
    } catch (err) {
        console.error("[addListingMemberHandler] error:", err)

        if (res.headersSent) {
            return
        }

        return res.status(500).json({ message: "Lỗi hệ thống" })
    }
}