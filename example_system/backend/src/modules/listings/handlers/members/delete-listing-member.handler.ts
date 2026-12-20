import type { Response } from "express"
import { db } from "../../../../config/db"
import { AuthedRequest } from "../../../../lib/auth"
import { writeAudit } from "../../../../lib/audit"

type Role = "MANAGER" | "AGENT"

export async function deleteListingMemberHandler(req: AuthedRequest, res: Response) {
    const listingId = Number(req.params.listingId || 0)

    const code = String((req.query.userCode ?? "") as string).trim()
    const roleRaw = String((req.query.role ?? "") as string).trim().toUpperCase()
    const role: Role | null =
        roleRaw === "MANAGER" || roleRaw === "AGENT" ? (roleRaw as Role) : null

    if (!Number.isFinite(listingId) || listingId <= 0) {
        return res.status(400).json({ message: "ID nhà không hợp lệ" })
    }

    if (!code) {
        return res.status(400).json({ message: "Mã người dùng không được để trống" })
    }

    if (!role) {
        return res.status(400).json({ message: "Role không hợp lệ (chỉ nhận MANAGER hoặc AGENT)" })
    }

    const user = req.user
    if (!user) {
        return res.status(401).json({ message: "Bạn chưa đăng nhập" })
    }

    const actorCode = String(user.code || "").trim()
    if (!actorCode) {
        return res.status(401).json({ message: "Không xác định được người dùng" })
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

        if (code === String(listing.host_user_code || "") && role === "AGENT") {
            return res.status(400).json({
                message: "Không thể xóa chủ nhà khỏi danh sách môi giới",
            })
        }

        const memberRow = await db("listing_members")
            .select("id", "status")
            .where({
                listing_id: listingId,
                user_code: code,
                role,
            })
            .first()

        if (!memberRow?.id) {
            return res.status(404).json({
                message: "Thành viên không tồn tại trong nhà",
            })
        }

        const isHost = String(listing.host_user_code || "") === actorCode
        const isPrivileged = isHost || isAdmin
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
            return res.status(403).json({
                message: "Bạn không có quyền xóa quản lý",
            })
        }

        if (role === "AGENT" && !isPrivileged && !canManageAgents) {
            return res.status(403).json({
                message: "Bạn không có quyền xóa môi giới",
            })
        }

        const targetUser = await db("users")
            .select("full_name")
            .where({ code })
            .first()

        const out = await db.transaction(async (trx) => {
            await trx("listing_members")
                .where({
                    listing_id: listingId,
                    user_code: code,
                    role,
                })
                .del()

            if (role === "MANAGER") {
                await trx("manager_permissions")
                    .where({
                        listing_id: listingId,
                        manager_user_code: code,
                    })
                    .del()
            }

            const action = role === "MANAGER" ? "REMOVE_LISTING_MANAGER" : "REMOVE_LISTING_AGENT"
            const actionLabel = role === "MANAGER" ? "Xóa quản lý" : "Xóa môi giới"

            await writeAudit(trx, {
                actorType: "USER",
                actorUserCode: actorCode,
                actorFullName: user.fullName ?? null,
                actorRoleOnListing,
                listingId,
                action,
                actionLabel,
                entityType: "LISTING_MEMBER",
                entityId: Number(memberRow.id),
                payload: {
                    targetUserCode: code,
                    targetFullName: targetUser?.full_name ?? null,
                },
            })

            return {
                status: 200 as const,
                body: { message: "Đã xóa thành viên" },
            }
        })

        return res.status(out.status).json(out.body)
    } catch (err) {
        console.error("[deleteListingMemberHandler] error:", err)

        if (res.headersSent) {
            return
        }

        return res.status(500).json({ message: "Lỗi hệ thống" })
    }
}