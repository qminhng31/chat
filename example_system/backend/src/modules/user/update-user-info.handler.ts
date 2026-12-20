import type { Response } from "express"
import { db } from "../../config/db"
import type { AuthedRequest } from "../../lib/auth"
import { normalizeAndValidatePhoneVN } from "../../lib/phone"
import { zodErrorsToFieldErrors } from "../auth/auth.util"
import z from "zod"

export const UpdateUserInfoSchema = z.object({
    fullName: z.string().optional(),
    full_name: z.string().optional(),
    email: z.string().optional(),
    phone: z.string().optional(),
    verificationSessionId: z.string().optional(),
    dob: z.union([z.string(), z.null()]).optional(),
    gender: z.union([z.enum(["MALE", "FEMALE", "OTHER"]), z.null()]).optional(),
})

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function normalizeFullName(v?: string) {
    if (v === undefined) return undefined
    return v.trim().replace(/\s+/g, " ")
}

function normalizeEmail(v?: string) {
    if (v === undefined) return undefined
    return v.trim().toLowerCase()
}

function normalizePhone(v?: string) {
    if (v === undefined) return undefined
    return v.trim()
}

function isValidDob(value: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return false
    }

    const [y, m, d] = value.split("-").map(Number)

    if (!y || !m || !d) {
        return false
    }

    const date = new Date(Date.UTC(y, m - 1, d))

    if (
        date.getUTCFullYear() !== y ||
        date.getUTCMonth() !== m - 1 ||
        date.getUTCDate() !== d
    ) {
        return false
    }

    const now = new Date()
    const todayUtc = Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate()
    )

    if (date.getTime() > todayUtc) {
        return false
    }

    return true
}

function formatDateOnly(value: unknown): string | null {
    if (!value) return null

    if (typeof value === "string") {
        const s = value.slice(0, 10)
        return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null
    }

    if (value instanceof Date) {
        return value.toISOString().slice(0, 10)
    }

    return null
}

export async function updateUserInfoHandler(req: AuthedRequest, res: Response) {
    try {
        const userId = req.user?.id

        if (!userId) {
            return res.status(401).json({ message: "Chưa đăng nhập" })
        }

        const parsed = UpdateUserInfoSchema.safeParse(req.body)

        if (!parsed.success) {
            return res.status(400).json({
                errors: zodErrorsToFieldErrors(parsed.error.issues),
            })
        }

        const input = parsed.data
        const hasAnyField =
            input.fullName !== undefined ||
            input.full_name !== undefined ||
            input.email !== undefined ||
            input.phone !== undefined ||
            input.dob !== undefined ||
            input.gender !== undefined

        if (!hasAnyField) {
            return res.status(400).json({
                errors: { form: "Không có dữ liệu để cập nhật" },
            })
        }

        const fullNameInput = input.fullName ?? input.full_name
        const fullName = normalizeFullName(fullNameInput)
        if (fullNameInput !== undefined && !fullName) {
            return res.status(400).json({
                errors: { fullName: "Họ và tên không được để trống" },
            })
        }
        if (fullName && fullName.length > 255) {
            return res.status(400).json({
                errors: { fullName: "Họ và tên quá dài" },
            })
        }

        const email = normalizeEmail(input.email)
        if (input.email !== undefined && !email) {
            return res.status(400).json({
                errors: { email: "Email không hợp lệ" },
            })
        }
        if (email !== undefined) {
            if (email.length > 255 || !EMAIL_REGEX.test(email)) {
                return res.status(400).json({
                    errors: { email: "Email không hợp lệ" },
                })
            }
        }

        let phone: string | undefined
        if (input.phone !== undefined) {
            const rawPhone = normalizePhone(input.phone)

            try {
                phone = normalizeAndValidatePhoneVN(rawPhone || "")
            } catch (err: any) {
                return res.status(400).json({
                    errors: { phone: err.message },
                })
            }
        }

        const dob = input.dob
        const gender = input.gender
        const verificationSessionId = input.verificationSessionId

        if (typeof dob === "string" && !isValidDob(dob)) {
            return res.status(400).json({
                errors: { dob: "Ngày sinh không hợp lệ" },
            })
        }

        const currentUser = await db("users")
            .select(
                "id",
                "code",
                "email",
                "phone",
                "full_name",
                "dob",
                "gender",
                "role",
                "status",
                "avatar_object_key"
            )
            .where({ id: userId })
            .first()

        if (!currentUser) {
            return res.status(404).json({ message: "Không tìm thấy người dùng" })
        }

        if (email !== undefined) {
            const existedEmail = await db("users")
                .select("id")
                .whereRaw("LOWER(email) = ?", [email])
                .andWhereNot({ id: userId })
                .first()

            if (existedEmail) {
                return res.status(409).json({ errors: { email: "Email đã tồn tại" } })
            }
        }

        if (phone !== undefined) {
            const existedPhone = await db("users")
                .select("id")
                .where({ phone })
                .andWhereNot({ id: userId })
                .first()

            if (existedPhone) {
                return res.status(409).json({ errors: { phone: "Số điện thoại đã tồn tại" } })
            }
        }

        const emailChanged = email !== undefined && email !== currentUser.email
        const phoneChanged = phone !== undefined && phone !== currentUser.phone

        let verificationSession: any = null

        if (emailChanged || phoneChanged) {
            if (!verificationSessionId) {
                return res.status(400).json({
                    errors: {
                        verificationSessionId:
                            "Cần verificationSessionId để cập nhật email hoặc số điện thoại",
                    },
                })
            }

            verificationSession = await db("profile_update_verifications")
                .where({
                    verification_session_id: verificationSessionId,
                    user_id: userId,
                })
                .first()

            if (!verificationSession) {
                return res.status(404).json({
                    message: "Phiên xác minh không tồn tại, vui lòng thực hiện lại",
                })
            }

            if (verificationSession.completed_at) {
                return res.status(400).json({
                    message: "Phiên xác minh đã được sử dụng",
                })
            }

            if (
                emailChanged &&
                (!verificationSession.email_verified ||
                    verificationSession.next_email !== email)
            ) {
                return res.status(400).json({
                    errors: {
                        email: "Email mới chưa được xác minh OTP",
                    },
                })
            }

            if (
                phoneChanged &&
                (!verificationSession.phone_verified ||
                    verificationSession.next_phone !== phone)
            ) {
                return res.status(400).json({
                    errors: {
                        phone: "Số điện thoại mới chưa được xác minh OTP",
                    },
                })
            }
        }

        const patch: Record<string, unknown> = {}
        let hasChanges = false

        if (fullName !== undefined && fullName !== currentUser.full_name) {
            patch.full_name = fullName
            hasChanges = true
        }

        if (email !== undefined && email !== currentUser.email) {
            patch.email = email
            hasChanges = true
        }

        if (phone !== undefined && phone !== currentUser.phone) {
            patch.phone = phone
            hasChanges = true
        }

        if (dob !== undefined) {
            const currentDob = formatDateOnly(currentUser.dob)

            if (dob !== currentDob) {
                patch.dob = dob
                hasChanges = true
            }
        }

        if (gender !== undefined && gender !== currentUser.gender) {
            patch.gender = gender
            hasChanges = true
        }

        if (!hasChanges) {
            return res.status(200).json({
                message: "Không có thay đổi",
                user: {
                    id: currentUser.id,
                    code: currentUser.code,
                    email: currentUser.email,
                    phone: currentUser.phone,
                    fullName: currentUser.full_name,
                    dob: formatDateOnly(currentUser.dob),
                    gender: currentUser.gender,
                    role: currentUser.role,
                    status: currentUser.status,
                    avatarObjectKey: currentUser.avatar_object_key,
                },
            })
        }

        patch.updated_at = new Date()

        await db("users").where({ id: userId }).update(patch)

        if (verificationSession) {
            await db("profile_update_verifications")
                .where({ id: verificationSession.id })
                .update({
                    completed_at: new Date(),
                    updated_at: new Date(),
                })
        }

        const updatedUser = await db("users")
            .select(
                "id",
                "code",
                "email",
                "phone",
                "full_name",
                "dob",
                "gender",
                "role",
                "status",
                "avatar_object_key"
            )
            .where({ id: userId })
            .first()

        return res.status(200).json({
            message: "Cập nhật thông tin cá nhân thành công",
            user: {
                id: updatedUser.id,
                code: updatedUser.code,
                email: updatedUser.email,
                phone: updatedUser.phone,
                fullName: updatedUser.full_name,
                dob: formatDateOnly(updatedUser.dob),
                gender: updatedUser.gender,
                role: updatedUser.role,
                status: updatedUser.status,
                avatarObjectKey: updatedUser.avatar_object_key,
            },
        })
    } catch (error) {
        console.error("updateUserInfoHandler error", error)
        return res.status(500).json({ message: "Cập nhật thông tin cá nhân thất bại" })
    }
}
