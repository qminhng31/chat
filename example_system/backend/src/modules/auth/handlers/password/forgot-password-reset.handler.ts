import { Request, Response } from "express"
import bcrypt from "bcrypt"
import { db } from "../../../../config/db"
import { ForgotResetSchema } from "../../auth.schemas"
import { zodErrorsToFieldErrors } from "../../auth.util"

export async function forgotResetHandler(req: Request, res: Response) {
    const parsed = ForgotResetSchema.safeParse(req.body)
    if (!parsed.success) {
        return res.status(400).json({ errors: zodErrorsToFieldErrors(parsed.error.issues) })
    }

    const { resetSessionId, newPassword } = parsed.data

    const s = await db("password_reset_sessions")
        .where({ reset_session_id: resetSessionId })
        .first()

    if (!s) {
        return res.status(404).json({ message: "Phiên đặt lại mật khẩu không tồn tại" })
    }

    if (s.used_at) {
        return res.status(400).json({ message: "Phiên đặt lại mật khẩu đã được sử dụng" })
    }

    if (!s.expires_at || new Date(s.expires_at).getTime() < Date.now()) {
        return res.status(400).json({ message: "Phiên đặt lại mật khẩu đã hết hạn" })
    }

    const passwordHash = await bcrypt.hash(newPassword, 12)

    await db.transaction(async (trx) => {
        await trx("users")
            .where({ id: s.user_id })
            .update({ password_hash: passwordHash })

        await trx("password_reset_sessions")
            .where({ id: s.id })
            .update({ used_at: new Date() })
    })

    return res.json({ ok: true })
}