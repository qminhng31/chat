import type { Response } from "express"
import { db } from "../../../../config/db"
import type { AuthedRequest } from "../../../../lib/auth"

export async function getAuthSessionsHandler(req: AuthedRequest, res: Response) {
    try {
        const userId = req.user?.id
        const currentSessionId = (req.user as any)?.sessionId || null

        if (!userId) {
            return res.status(401).json({ message: "Chưa đăng nhập" })
        }

        const sessions = await db("auth_sessions")
            .select(
                "id",
                "device_name",
                "ip",
                "user_agent",
                "created_at",
                "last_used_at",
                "expires_at"
            )
            .where({ user_id: userId, is_revoked: false })
            .where("expires_at", ">", new Date())
            .orderBy("last_used_at", "desc")
            .orderBy("created_at", "desc")

        return res.json({
            sessions: sessions.map((s) => ({
                id: String(s.id),
                deviceName: s.device_name,
                ip: s.ip,
                userAgent: s.user_agent,
                createdAt: s.created_at,
                lastUsedAt: s.last_used_at,
                expiresAt: s.expires_at,
                isCurrent: currentSessionId
                    ? String(s.id) === String(currentSessionId)
                    : false,
            })),
        })
    } catch (err) {
        console.error("getAuthSessionsHandler error:", err)
        return res.status(500).json({
            message: "Không thể tải danh sách thiết bị đăng nhập",
        })
    }
}