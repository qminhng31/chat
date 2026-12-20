import type { Response } from "express"
import z from "zod"
import { db } from "../../config/db"
import type { AuthedRequest } from "../../lib/auth"
import { compareOtp } from "../../lib/otp"
import { zodErrorsToFieldErrors } from "../auth/auth.util"

const VerifyProfileUpdateSchema = z.object({
    verificationSessionId: z.string(),
    channel: z.enum(["EMAIL", "PHONE"]),
    code: z.string(),
})

export async function updateProfileInfoVerifyHandler(
    req: AuthedRequest,
    res: Response
) {
    const userId = req.user?.id

    if (!userId) {
        return res.status(401).json({ message: "Chưa đăng nhập" })
    }

    const parsed = VerifyProfileUpdateSchema.safeParse(req.body)

    if (!parsed.success) {
        return res.status(400).json({
            errors: zodErrorsToFieldErrors(parsed.error.issues),
        })
    }

    const { verificationSessionId, channel, code } = parsed.data

    const session = await db("profile_update_verifications")
        .where({
            verification_session_id: verificationSessionId,
            user_id: userId,
        })
        .first()

    if (!session) {
        return res.status(404).json({
            message: "Phiên xác minh không tồn tại, vui lòng thực hiện lại",
        })
    }

    if (session.completed_at) {
        return res.status(400).json({
            message: "Phiên xác minh đã được sử dụng",
        })
    }

    const MAX_ATTEMPTS = 5

    if (channel === "EMAIL") {
        if (!session.next_email) {
            return res.status(400).json({
                errors: { channel: "Phiên này không yêu cầu xác minh email" },
            })
        }

        if (session.email_verified) {
            return res.json({
                ok: true,
                emailVerified: true,
                phoneVerified: !!session.phone_verified,
            })
        }

        if (
            !session.email_expires_at ||
            new Date(session.email_expires_at).getTime() < Date.now()
        ) {
            return res.status(400).json({
                errors: { code: "OTP đã hết hạn" },
            })
        }

        if (session.email_attempts >= MAX_ATTEMPTS) {
            return res.status(429).json({
                errors: { code: "Bạn đã nhập sai quá nhiều lần" },
            })
        }

        const ok = await compareOtp(code, session.email_code_hash)

        if (!ok) {
            await db("profile_update_verifications")
                .where({ id: session.id })
                .update({
                    email_attempts: session.email_attempts + 1,
                    updated_at: new Date(),
                })

            return res.status(400).json({
                errors: { code: "OTP không khớp" },
            })
        }

        await db("profile_update_verifications")
            .where({ id: session.id })
            .update({
                email_verified: true,
                updated_at: new Date(),
            })
    } else {
        if (!session.next_phone) {
            return res.status(400).json({
                errors: { channel: "Phiên này không yêu cầu xác minh số điện thoại" },
            })
        }

        if (session.phone_verified) {
            return res.json({
                ok: true,
                emailVerified: !!session.email_verified,
                phoneVerified: true,
            })
        }

        if (
            !session.phone_expires_at ||
            new Date(session.phone_expires_at).getTime() < Date.now()
        ) {
            return res.status(400).json({
                errors: { code: "OTP đã hết hạn" },
            })
        }

        if (session.phone_attempts >= MAX_ATTEMPTS) {
            return res.status(429).json({
                errors: { code: "Bạn đã nhập sai quá nhiều lần" },
            })
        }

        const ok = await compareOtp(code, session.phone_code_hash)

        if (!ok) {
            await db("profile_update_verifications")
                .where({ id: session.id })
                .update({
                    phone_attempts: session.phone_attempts + 1,
                    updated_at: new Date(),
                })

            return res.status(400).json({
                errors: { code: "OTP không khớp" },
            })
        }

        await db("profile_update_verifications")
            .where({ id: session.id })
            .update({
                phone_verified: true,
                updated_at: new Date(),
            })
    }

    const after = await db("profile_update_verifications")
        .where({ id: session.id })
        .first()

    return res.json({
        ok: true,
        emailVerified: !!after?.email_verified,
        phoneVerified: !!after?.phone_verified,
    })
}
