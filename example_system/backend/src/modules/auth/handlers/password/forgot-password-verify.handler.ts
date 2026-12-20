import { Request, Response } from "express"
import { db } from "../../../../config/db"
import { compareOtp } from "../../../../lib/otp"
import { ForgotVerifySchema } from "../../auth.schemas"
import { zodErrorsToFieldErrors } from "../../auth.util"

export async function forgotVerifyHandler(req: Request, res: Response) {
    const parsed = ForgotVerifySchema.safeParse(req.body)
    if (!parsed.success) {
        return res.status(400).json({ errors: zodErrorsToFieldErrors(parsed.error.issues) })
    }

    const { resetSessionId, channel, code } = parsed.data

    const s = await db("password_reset_sessions")
        .where({ reset_session_id: resetSessionId })
        .first()

    if (!s) {
        return res.status(404).json({ message: "Phiên đặt lại mật khẩu không tồn tại, vui lòng thực hiện lại" })
    }

    if (s.used_at) {
        return res.status(400).json({ message: "Phiên đặt lại mật khẩu đã được sử dụng" })
    }

    if (!s.expires_at || new Date(s.expires_at).getTime() < Date.now()) {
        return res.status(400).json({ message: "Phiên đặt lại mật khẩu đã hết hạn" })
    }

    if (channel === "EMAIL") {
        if (s.email_verified) {
            return res.json({ ok: true, emailVerified: true, phoneVerified: !!s.phone_verified })
        }

        const ok = await compareOtp(code, s.email_code_hash)
        if (!ok) {
            return res.status(400).json({ message: "OTP không khớp" })
        }

        await db("password_reset_sessions")
            .where({ id: s.id })
            .update({ email_verified: true })
    } else {
        if (s.phone_verified) {
            return res.json({ ok: true, emailVerified: !!s.email_verified, phoneVerified: true })
        }

        const ok = await compareOtp(code, s.phone_code_hash)
        if (!ok) {
            return res.status(400).json({ message: "OTP không khớp" })
        }

        await db("password_reset_sessions")
            .where({ id: s.id })
            .update({ phone_verified: true })
    }

    const after = await db("password_reset_sessions")
        .where({ id: s.id })
        .first()

    return res.json({
        ok: true,
        emailVerified: !!after.email_verified,
        phoneVerified: !!after.phone_verified,
    })
}