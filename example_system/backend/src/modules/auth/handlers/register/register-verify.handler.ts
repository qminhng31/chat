import { Request, Response } from "express"
import { db } from "../../../../config/db"
import { normalizeAndValidatePhoneVN } from "../../../../lib/phone"
import { compareOtp } from "../../../../lib/otp"
import { RegisterVerifySchema } from "../../auth.schemas"
import { zodErrorsToFieldErrors } from "../../auth.util"

export async function registerVerifyHandler(req: Request, res: Response) {
    const parsed = RegisterVerifySchema.safeParse(req.body)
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

    const { channel, code } = parsed.data

    const v = await db("signup_verifications")
        .where({ email, phone })
        .first()

    if (!v) {
        return res.status(404).json({ message: "Chưa có phiên xác minh, hãy bấm gửi OTP trước" })
    }

    const MAX_ATTEMPTS = 5

    if (channel === "EMAIL") {
        if (v.email_verified) {
            return res.json({ ok: true, emailVerified: true, phoneVerified: !!v.phone_verified })
        }

        if (!v.email_expires_at || new Date(v.email_expires_at).getTime() < Date.now()) {
            return res.status(400).json({ errors: { code: "OTP đã hết hạn" } })
        }

        if (v.email_attempts >= MAX_ATTEMPTS) {
            return res.status(429).json({ errors: { code: "Bạn đã nhập sai quá nhiều lần" } })
        }

        const ok = await compareOtp(code, v.email_code_hash)
        if (!ok) {
            await db("signup_verifications")
                .where({ id: v.id })
                .update({
                    email_attempts: v.email_attempts + 1,
                })

            return res.status(400).json({ errors: { code: "OTP không khớp" } })
        }

        await db("signup_verifications")
            .where({ id: v.id })
            .update({
                email_verified: true,
            })
    } else {
        if (v.phone_verified) {
            return res.json({ ok: true, emailVerified: !!v.email_verified, phoneVerified: true })
        }

        if (!v.phone_expires_at || new Date(v.phone_expires_at).getTime() < Date.now()) {
            return res.status(400).json({ errors: { code: "OTP đã hết hạn" } })
        }

        if (v.phone_attempts >= MAX_ATTEMPTS) {
            return res.status(429).json({ errors: { code: "Bạn đã nhập sai quá nhiều lần" } })
        }

        const ok = await compareOtp(code, v.phone_code_hash)
        if (!ok) {
            await db("signup_verifications")
                .where({ id: v.id })
                .update({
                    phone_attempts: v.phone_attempts + 1,
                })

            return res.status(400).json({ errors: { code: "OTP không khớp" } })
        }

        await db("signup_verifications")
            .where({ id: v.id })
            .update({
                phone_verified: true,
            })
    }

    const after = await db("signup_verifications")
        .where({ id: v.id })
        .first()

    return res.json({
        ok: true,
        emailVerified: !!after.email_verified,
        phoneVerified: !!after.phone_verified,
    })
}