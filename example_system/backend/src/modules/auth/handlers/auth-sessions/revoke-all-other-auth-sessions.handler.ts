import type { Response } from "express"
import { db } from "../../../../config/db"
import type { AuthedRequest } from "../../../../lib/auth"

export async function revokeOtherAuthSessionsHandler(req: AuthedRequest, res: Response) {
    try {
        const userId = req.user?.id
        const currentSessionId = (req.user as any)?.sessionId || null

        if (!userId) {
            return res.status(401).json({ message: "Chưa đăng nhập" })
        }

        const q = db("auth_sessions")
            .where({
                user_id: userId,
                is_revoked: false,
            })
            .where("expires_at", ">", new Date())

        if (currentSessionId) {
            q.whereNot({ id: currentSessionId })
        }

        const affected = await q.update({
            is_revoked: true,
            revoked_at: db.fn.now(),
        })

        return res.json({
            message: "Đã đăng xuất các thiết bị khác",
            count: affected,
        })
    } catch (err) {
        console.error("revokeOtherAuthSessionsHandler error:", err)
        return res.status(500).json({
            message: "Không thể đăng xuất các thiết bị khác",
        })
    }
}