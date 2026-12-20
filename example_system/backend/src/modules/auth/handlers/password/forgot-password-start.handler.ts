import { Request, Response } from "express"
import dayjs from "dayjs"
import { db } from "../../../../config/db"
import { normalizeAndValidatePhoneVN, toE164VN } from "../../../../lib/phone"
import { genOtp6, hashOtp } from "../../../../lib/otp"
import { sendEmailOtp } from "../../../../lib/mailer"
import { sendSmsOtp } from "../../../../lib/sms"
import { ForgotStartSchema } from "../../auth.schemas"
import { zodErrorsToFieldErrors } from "../../auth.util"

export async function forgotStartHandler(req: Request, res: Response) {
    const parsed = ForgotStartSchema.safeParse(req.body)
    if (!parsed.success) {
        return res.status(400).json({ errors: zodErrorsToFieldErrors(parsed.error.issues) })
    }

    const email = parsed.data.email.toLowerCase().trim()

    let phone: string
    try {
        phone = normalizeAndValidatePhoneVN(parsed.data.phone)
    } catch (err: any) {
        return res.status(400).json({ errors: { phone: err.message } })
    }

    const fullName = parsed.data.fullName.trim()

    const user = await db("users")
        .where({ email, phone })
        .first()

    if (!user) {
        return res.status(400).json({ message: "Không tìm thấy tài khoản khớp với thông tin này" })
    }

    if ((user.full_name || "").trim() !== fullName) {
        return res.status(400).json({ message: "Họ và tên không khớp với tài khoản" })
    }

    const resetSessionId = `${Date.now()}_${Math.random().toString(16).slice(2)}`
    const emailOtp = genOtp6()
    const phoneOtp = genOtp6()

    const emailHash = await hashOtp(emailOtp)
    const phoneHash = await hashOtp(phoneOtp)

    const expiresAt = dayjs().add(10, "minute").toDate()

    await db("password_reset_sessions").insert({
        reset_session_id: resetSessionId,
        user_id: user.id,
        email,
        phone,
        email_code_hash: emailHash,
        phone_code_hash: phoneHash,
        email_verified: false,
        phone_verified: false,
        expires_at: expiresAt,
    })

    await sendEmailOtp(email, emailOtp)
    await sendSmsOtp(toE164VN(phone), phoneOtp)

    return res.json({
        resetSessionId,
        expiresAt,
    })
}