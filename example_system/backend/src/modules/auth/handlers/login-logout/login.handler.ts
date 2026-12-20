import { Request, Response } from "express"
import bcrypt from "bcrypt"
import validator from "validator"
import { db } from "../../../../config/db"
import { signAccessToken, signRefreshToken } from "../../../../lib/jwt"
import { normalizeAndValidatePhoneVN } from "../../../../lib/phone"
import { LoginSchema } from "../../auth.schemas"
import { refreshCookieOptions, zodErrorsToFieldErrors } from "../../auth.util"
import { UAParser } from "ua-parser-js"

function getDeviceName(userAgent?: string | null) {
    const parser = new UAParser(userAgent || "")
    const result = parser.getResult()

    const os = result.os.name || "Unknown OS"
    const browser = result.browser.name || "Unknown Browser"
    const device = result.device.model || ""

    return device
        ? `${device} • ${os} • ${browser}`
        : `${os} • ${browser}`
}

export async function loginHandler(req: Request, res: Response) {
    try {
        const parsed = LoginSchema.safeParse(req.body)

        if (!parsed.success) {
            return res.status(400).json({
                errors: zodErrorsToFieldErrors(parsed.error.issues),
            })
        }

        const rawIdentifier = String(parsed.data.identifier || "")
        const identifier = rawIdentifier.trim()
        const password = parsed.data.password

        let user: any = null

        if (validator.isEmail(identifier.toLowerCase())) {
            const email = identifier.toLowerCase()

            user = await db("users").where({ email }).first()

            if (!user) {
                return res.status(401).json({
                    errors: { identifier: "Email không tồn tại" },
                })
            }
        } else if (/^\d{5}$/.test(identifier)) {
            user = await db("users").where({ code: identifier }).first()

            if (!user) {
                return res.status(401).json({
                    errors: { identifier: "Mã người dùng không tồn tại" },
                })
            }
        } else {
            let phone: string

            try {
                phone = normalizeAndValidatePhoneVN(identifier)
            } catch (err: any) {
                return res.status(401).json({
                    errors: { identifier: err.message || "Thông tin đăng nhập không hợp lệ" },
                })
            }

            user = await db("users").where({ phone }).first()

            if (!user) {
                return res.status(401).json({
                    errors: { identifier: "Số điện thoại không tồn tại" },
                })
            }
        }

        if (user.status !== "ACTIVE") {
            return res.status(401).json({
                errors: { identifier: "Tài khoản đã bị vô hiệu hoá" },
            })
        }

        const ok = await bcrypt.compare(password, user.password_hash)

        if (!ok) {
            return res.status(401).json({
                errors: { password: "Mật khẩu không đúng" },
            })
        }

        const accessTtl = Number(process.env.ACCESS_TOKEN_TTL_SECONDS || "900")
        const refreshDays = Number(process.env.REFRESH_TOKEN_TTL_DAYS || "14")
        const expiresAt = new Date(Date.now() + refreshDays * 24 * 3600 * 1000)
        const userAgent = req.get("user-agent") ?? null

        const refreshTokenPayload = await db.transaction(async (trx) => {
            const insertedRows = await trx("auth_sessions")
                .insert({
                    user_id: user.id,
                    refresh_token_hash: "TEMP",
                    expires_at: expiresAt,
                    ip: req.ip,
                    user_agent: userAgent,
                    device_name: getDeviceName(userAgent),
                })
                .returning<{ id: number }[]>("id")

            const sessionId = Number(insertedRows[0]?.id)

            if (!Number.isFinite(sessionId) || sessionId <= 0) {
                throw new Error("Không tạo được phiên đăng nhập")
            }

            const refreshToken = await signRefreshToken(
                String(sessionId),
                String(user.id),
                refreshDays
            )

            const refreshHash = await bcrypt.hash(refreshToken, 12)

            await trx("auth_sessions")
                .where({ id: sessionId })
                .update({ refresh_token_hash: refreshHash })

            return {
                sessionId,
                refreshToken,
            }
        })

        const accessToken = await signAccessToken(
            {
                sub: String(user.id),
                email: user.email,
                code: user.code,
                fullName: user.full_name,
                role: user.role,
                sessionId: refreshTokenPayload.sessionId,
            },
            accessTtl
        )

        res.cookie("refresh_token", refreshTokenPayload.refreshToken, {
            ...refreshCookieOptions(),
            expires: expiresAt,
        })

        return res.status(200).json({
            ok: true,
            accessToken,
            user: {
                id: user.id,
                role: user.role,
                code: user.code,
                email: user.email,
                phone: user.phone,
                fullName: user.full_name,
            },
        })
    } catch (err: any) {
        console.error("loginHandler error:", err)

        return res.status(500).json({
            message: "Đăng nhập thất bại",
            detail: err?.message || "Lỗi không xác định",
        })
    }
}