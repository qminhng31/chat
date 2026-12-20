import type { Response } from "express"
import { db } from "../../../../config/db"
import type { AuthedRequest } from "../../../../lib/auth"

function toPositiveIntOrNull(v: any): number | null {
    const n = Number(v)
    if (!Number.isFinite(n)) return null
    const i = Math.trunc(n)
    if (i <= 0) return null
    return i
}

export async function revokeAuthSessionHandler(req: AuthedRequest, res: Response) {
    try {
        const userId = req.user?.id
        const currentSessionId = (req.user as any)?.sessionId || null
        const sessionId = toPositiveIntOrNull(req.params.sessionId)

        if (!userId) {
            return res.status(401).json({ message: "Chưa đăng nhập" })
        }

        if (!sessionId) {
            return res.status(400).json({ message: "sessionId không hợp lệ" })
        }

        if (currentSessionId && String(sessionId) === String(currentSessionId)) {
            return res.status(400).json({
                message: "Vui lòng dùng đăng xuất để thoát thiết bị hiện tại",
            })
        }

        const affected = await db("auth_sessions")
            .where({
                id: sessionId,
                user_id: userId,
                is_revoked: false,
            })
            .where("expires_at", ">", new Date())
            .update({
                is_revoked: true,
                revoked_at: db.fn.now(),
            })

        if (!affected) {
            return res.status(404).json({
                message: "Không tìm thấy phiên đăng nhập",
            })
        }

        return res.json({
            message: "Đã đăng xuất thiết bị",
        })
    } catch (err) {
        console.error("revokeAuthSessionHandler error:", err)
        return res.status(500).json({
            message: "Không thể đăng xuất thiết bị",
        })
    }
}