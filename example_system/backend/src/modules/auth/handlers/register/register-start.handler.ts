import { Request, Response } from "express"
import dayjs from "dayjs"
import { db } from "../../../../config/db"
import { normalizeAndValidatePhoneVN, toE164VN } from "../../../../lib/phone"
import { genOtp6, hashOtp } from "../../../../lib/otp"
import { sendEmailOtp } from "../../../../lib/mailer"
import { sendSmsOtp } from "../../../../lib/sms"
import { RegisterStartSchema } from "../../auth.schemas"
import { zodErrorsToFieldErrors } from "../../auth.util"

export async function registerStartHandler(req: Request, res: Response) {
    const parsed = RegisterStartSchema.safeParse(req.body)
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

    if (await db("users").where({ email }).first()) {
        return res.status(409).json({ errors: { email: "Email đã tồn tại" } })
    }

    if (await db("users").where({ phone }).first()) {
        return res.status(409).json({ errors: { phone: "Số điện thoại đã tồn tại" } })
    }

    const emailCode = genOtp6()
    const phoneCode = genOtp6()

    const emailHash = await hashOtp(emailCode)
    const phoneHash = await hashOtp(phoneCode)

    const ttlMinutes = 5
    const emailExp = dayjs().add(ttlMinutes, "minute").toDate()
    const phoneExp = dayjs().add(ttlMinutes, "minute").toDate()

    await db("signup_verifications")
        .insert({
            email,
            phone,
            email_code_hash: emailHash,
            phone_code_hash: phoneHash,
            email_verified: false,
            phone_verified: false,
            email_expires_at: emailExp,
            phone_expires_at: phoneExp,
            email_attempts: 0,
            phone_attempts: 0,
        })
        .onConflict(["email", "phone"])
        .merge({
            email_code_hash: emailHash,
            phone_code_hash: phoneHash,
            email_verified: false,
            phone_verified: false,
            email_expires_at: emailExp,
            phone_expires_at: phoneExp,
            email_attempts: 0,
            phone_attempts: 0,
            updated_at: db.fn.now(),
        })

    try {
        await Promise.all([
            sendEmailOtp(email, emailCode),
            sendSmsOtp(toE164VN(phone), phoneCode),
        ])
    } catch (err: any) {
        return res.status(500).json({
            message: "Không thể gửi OTP, vui lòng thử lại",
            detail: err?.message,
        })
    }

    return res.json({
        ok: true,
        message: "OTP đã được gửi tới email và số điện thoại",
    })
}