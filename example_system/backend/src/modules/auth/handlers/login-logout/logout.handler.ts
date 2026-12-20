import { Request, Response } from "express"
import { db } from "../../../../config/db"
import { verifyJwt } from "../../../../lib/jwt"
import { refreshCookieOptions } from "../../auth.util"

export async function logoutHandler(req: Request, res: Response) {
    const token = req.cookies?.refresh_token

    if (!token) {
        res.clearCookie("refresh_token", refreshCookieOptions())
        return res.json({ success: true })
    }

    try {
        const payload = verifyJwt<{ sid: string }>(token)

        await db("auth_sessions")
            .where({
                id: Number(payload.sid),
                user_id: Number(payload.sub),
            })
            .update({
                is_revoked: true,
            })
    } catch {
        // ignore
    }

    res.clearCookie("refresh_token", refreshCookieOptions())
    return res.json({ success: true })
}