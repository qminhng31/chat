import { Request, Response } from "express"
import bcrypt from "bcrypt"
import { db } from "../../../../config/db"
import { normalizeAndValidatePhoneVN } from "../../../../lib/phone"
import { RegisterSchema } from "../../auth.schemas"
import { generateUserCode, zodErrorsToFieldErrors } from "../../auth.util"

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

export async function registerHandler(req: Request, res: Response) {
    const parsed = RegisterSchema.safeParse(req.body)

    if (!parsed.success) {
        return res.status(400).json({
            errors: zodErrorsToFieldErrors(parsed.error.issues),
        })
    }

    const email = parsed.data.email.toLowerCase().trim()

    let phone: string

    try {
        phone = normalizeAndValidatePhoneVN(parsed.data.phone)
    } catch (err: any) {
        return res.status(400).json({
            errors: { phone: err.message },
        })
    }

    const { fullName, password, dob, gender } = parsed.data

    if (!isValidDob(dob)) {
        return res.status(400).json({
            errors: { dob: "Ngày sinh không hợp lệ" },
        })
    }

    const v = await db("signup_verifications")
        .where({ email, phone })
        .first()

    if (!v) {
        return res.status(403).json({
            errors: {
                email: "Bạn cần xác minh email & số điện thoại trước",
            },
        })
    }

    if (!v.email_verified || !v.phone_verified) {
        return res.status(403).json({
            errors: {
                email: v.email_verified ? "" : "Email chưa xác minh",
                phone: v.phone_verified ? "" : "Số điện thoại chưa xác minh",
            },
        })
    }

    if (await db("users").where({ email }).first()) {
        return res.status(409).json({
            errors: { email: "Email đã tồn tại" },
        })
    }

    if (await db("users").where({ phone }).first()) {
        return res.status(409).json({
            errors: { phone: "Số điện thoại đã tồn tại" },
        })
    }

    const passwordHash = await bcrypt.hash(password, 12)

    const id = await db.transaction(async (trx) => {
        const userCode = await generateUserCode(trx)

        const insertedRows = await trx("users")
            .insert({
                code: userCode,
                email,
                phone,
                full_name: fullName.trim(),
                dob,
                gender,
                password_hash: passwordHash,
                role: "USER",
                status: "ACTIVE",
                avatar_object_key: "users/avatars/default.jpg",
            })
            .returning<{ id: number }[]>("id")

        const userId = Number(insertedRows[0]?.id)

        if (!Number.isFinite(userId) || userId <= 0) {
            throw new Error("Không tạo được người dùng")
        }

        await trx("signup_verifications")
            .where({ id: v.id })
            .del()

        return userId
    })

    return res.status(201).json({
        id,
        email,
        phone,
        fullName,
        dob,
        gender,
    })
}
