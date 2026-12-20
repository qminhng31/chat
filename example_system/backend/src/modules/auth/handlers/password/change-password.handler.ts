import type { Response } from "express"
import bcrypt from "bcrypt"
import { z } from "zod"
import { db } from "../../../../config/db"
import type { AuthedRequest } from "../../../../lib/auth"

const ChangePasswordSchema = z.object({
    currentPassword: z.string().min(1, "Vui lòng nhập mật khẩu hiện tại"),
    newPassword: z.string().min(1, "Vui lòng nhập mật khẩu mới"),
})

export async function changePasswordHandler(req: AuthedRequest, res: Response) {
    try {
        const userId = req.user?.id

        if (!userId) {
            return res.status(401).json({ message: "Chưa đăng nhập" })
        }

        const parsed = ChangePasswordSchema.safeParse(req.body)

        if (!parsed.success) {
            return res.status(400).json({
                message: parsed.error.issues[0]?.message || "Dữ liệu không hợp lệ",
            })
        }

        const { currentPassword, newPassword } = parsed.data

        const user = await db("users")
            .select("id", "password_hash")
            .where({ id: userId })
            .first()

        if (!user) {
            return res.status(404).json({ message: "Không tìm thấy người dùng" })
        }

        const ok = await bcrypt.compare(currentPassword, user.password_hash)

        if (!ok) {
            return res.status(400).json({
                message: "Mật khẩu hiện tại không đúng",
            })
        }

        const passwordHash = await bcrypt.hash(newPassword, 12)

        await db("users")
            .where({ id: userId })
            .update({
                password_hash: passwordHash,
                updated_at: db.fn.now(),
            })

        return res.json({
            message: "Đổi mật khẩu thành công",
        })
    } catch (err) {
        console.error("changePasswordHandler error:", err)
        return res.status(500).json({
            message: "Không thể đổi mật khẩu",
        })
    }
}