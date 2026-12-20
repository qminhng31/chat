import { randomUUID } from "crypto"
import type { Response } from "express"
import dayjs from "dayjs"
import z from "zod"
import { db } from "../../config/db"
import type { AuthedRequest } from "../../lib/auth"
import { sendEmailOtp } from "../../lib/mailer"
import { genOtp6, hashOtp } from "../../lib/otp"
import { normalizeAndValidatePhoneVN, toE164VN } from "../../lib/phone"
import { sendSmsOtp } from "../../lib/sms"
import { zodErrorsToFieldErrors } from "../auth/auth.util"

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const StartProfileUpdateVerificationSchema = z.object({
    email: z.string().optional(),
    phone: z.string().optional(),
})

function normalizeEmail(value?: string) {
    if (value === undefined) return undefined
    return value.trim().toLowerCase()
}

export async function updateProfileInfoStartHandler(
    req: AuthedRequest,
    res: Response
) {
    const userId = req.user?.id

    if (!userId) {
        return res.status(401).json({ message: "Chưa đăng nhập" })
    }

    const parsed = StartProfileUpdateVerificationSchema.safeParse(req.body)

    if (!parsed.success) {
        return res.status(400).json({
            errors: zodErrorsToFieldErrors(parsed.error.issues),
        })
    }

    const email = normalizeEmail(parsed.data.email)

    if (parsed.data.email !== undefined) {
        if (!email || email.length > 255 || !EMAIL_REGEX.test(email)) {
            return res.status(400).json({
                errors: { email: "Email không hợp lệ" },
            })
        }
    }

    let phone: string | undefined

    if (parsed.data.phone !== undefined) {
        try {
            phone = normalizeAndValidatePhoneVN(parsed.data.phone)
        } catch (err: any) {
            return res.status(400).json({
                errors: { phone: err.message },
            })
        }
    }

    const currentUser = await db("users")
        .select("id", "email", "phone")
        .where({ id: userId })
        .first()

    if (!currentUser) {
        return res.status(404).json({ message: "Không tìm thấy người dùng" })
    }

    const emailChanged = email !== undefined && email !== currentUser.email
    const phoneChanged = phone !== undefined && phone !== currentUser.phone

    if (!emailChanged && !phoneChanged) {
        return res.status(400).json({
            errors: {
                form: "Email hoặc số điện thoại mới phải khác thông tin hiện tại",
            },
        })
    }

    if (emailChanged) {
        const existedEmail = await db("users")
            .select("id")
            .whereRaw("LOWER(email) = ?", [email])
            .andWhereNot({ id: userId })
            .first()

        if (existedEmail) {
            return res.status(409).json({
                errors: { email: "Email đã tồn tại" },
            })
        }
    }

    if (phoneChanged) {
        const existedPhone = await db("users")
            .select("id")
            .where({ phone })
            .andWhereNot({ id: userId })
            .first()

        if (existedPhone) {
            return res.status(409).json({
                errors: { phone: "Số điện thoại đã tồn tại" },
            })
        }
    }

    const verificationSessionId = randomUUID()
    const ttlMinutes = 5

    const emailCode = emailChanged ? genOtp6() : null
    const phoneCode = phoneChanged ? genOtp6() : null

    const emailHash = emailCode ? await hashOtp(emailCode) : null
    const phoneHash = phoneCode ? await hashOtp(phoneCode) : null

    await db("profile_update_verifications").insert({
        verification_session_id: verificationSessionId,
        user_id: userId,
        next_email: emailChanged ? email : null,
        next_phone: phoneChanged ? phone : null,
        email_code_hash: emailHash,
        phone_code_hash: phoneHash,
        email_verified: !emailChanged,
        phone_verified: !phoneChanged,
        email_expires_at: emailChanged
            ? dayjs().add(ttlMinutes, "minute").toDate()
            : null,
        phone_expires_at: phoneChanged
            ? dayjs().add(ttlMinutes, "minute").toDate()
            : null,
        email_attempts: 0,
        phone_attempts: 0,
    })

    try {
        const tasks: Promise<unknown>[] = []

        if (emailChanged && emailCode) {
            tasks.push(sendEmailOtp(email!, emailCode))
        }

        if (phoneChanged && phoneCode && phone) {
            tasks.push(sendSmsOtp(toE164VN(phone), phoneCode))
        }

        await Promise.all(tasks)
    } catch (err: any) {
        await db("profile_update_verifications")
            .where({ verification_session_id: verificationSessionId })
            .del()

        return res.status(500).json({
            message: "Không thể gửi OTP, vui lòng thử lại",
            detail: err?.message,
        })
    }

    return res.json({
        ok: true,
        message: "OTP đã được gửi",
        verificationSessionId,
        emailRequired: emailChanged,
        phoneRequired: phoneChanged,
    })
}
