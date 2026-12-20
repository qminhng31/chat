import { Request, Response } from "express"
import bcrypt from "bcrypt"
import { db } from "../../../../config/db"
import { signAccessToken, signRefreshToken, verifyJwt } from "../../../../lib/jwt"
import { refreshCookieOptions } from "../../auth.util"

export async function refreshHandler(req: Request, res: Response) {
    const token = req.cookies?.refresh_token
    if (!token) {
        return res.status(401).json({ message: "Thiếu refresh token" })
    }

    try {
        const payload = verifyJwt<{ sid: string }>(token)
        const sessionId = Number(payload.sid)
        const userId = Number(payload.sub)

        const accessTtl = Number(process.env.ACCESS_TOKEN_TTL_SECONDS || "900")
        const refreshDays = Number(process.env.REFRESH_TOKEN_TTL_DAYS || "14")

        const result = await db.transaction(async (trx) => {
            const session = await trx("auth_sessions")
                .where({ id: sessionId, user_id: userId })
                .forUpdate()
                .first()

            if (!session || session.is_revoked) {
                return { kind: "INVALID_SESSION" as const }
            }

            if (new Date(session.expires_at).getTime() < Date.now()) {
                return { kind: "EXPIRED" as const }
            }

            const ok = await bcrypt.compare(token, session.refresh_token_hash)
            if (!ok) {
                return { kind: "MISMATCH" as const }
            }

            const newExpiresAt = new Date(Date.now() + refreshDays * 24 * 3600 * 1000)
            const newRefresh = await signRefreshToken(String(sessionId), String(userId), refreshDays)
            const newRefreshHash = await bcrypt.hash(newRefresh, 12)

            await trx("auth_sessions")
                .where({ id: sessionId })
                .update({
                    refresh_token_hash: newRefreshHash,
                    last_used_at: new Date(),
                    expires_at: newExpiresAt,
                })

            const user = await trx("users")
                .where({ id: userId })
                .first()

            if (!user) {
                return { kind: "INVALID_SESSION" as const }
            }

            const accessToken = await signAccessToken(
                {
                    sub: String(user.id),
                    email: user.email,
                    code: user.code,
                    fullName: user.full_name,
                    role: user.role,
                },
                accessTtl,
            )

            return {
                kind: "OK" as const,
                accessToken,
                newRefresh,
                newExpiresAt,
            }
        })

        if (result.kind === "INVALID_SESSION") {
            return res.status(401).json({ message: "Phiên đăng nhập không hợp lệ" })
        }

        if (result.kind === "EXPIRED") {
            return res.status(401).json({ message: "Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại" })
        }

        if (result.kind === "MISMATCH") {
            return res.status(401).json({ message: "Token không hợp lệ" })
        }

        res.cookie("refresh_token", result.newRefresh, {
            ...refreshCookieOptions(),
            expires: result.newExpiresAt,
        })

        return res.json({ accessToken: result.accessToken })
    } catch {
        return res.status(401).json({ message: "Refresh token không hợp lệ, vui lòng đăng nhập lại" })
    }
}