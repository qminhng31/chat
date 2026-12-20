import type { Response } from "express"
import { db } from "../../config/db"
import type { AuthedRequest } from "../../lib/auth"
import {
    MINIO_BUCKET,
    deleteObject,
    presignGetObject,
    uploadToMinio,
} from "../../lib/minio"
import { prepareImageUpload } from "../../lib/upload"

export async function updateAvatarHandler(req: AuthedRequest, res: Response) {
    let uploadedKey: string | null = null

    try {
        const userId = req.user?.id
        const userCode = req.user?.code || null

        if (!userId || !userCode) {
            return res.status(401).json({ message: "Chưa đăng nhập" })
        }

        const file = req.file
        if (!file) {
            return res.status(400).json({ message: "Thiếu ảnh đại diện" })
        }

        const user = await db("users")
            .select("id", "code", "avatar_object_key")
            .where({ id: userId })
            .first()

        if (!user) {
            return res.status(404).json({ message: "Không tìm thấy người dùng" })
        }

        const prepared = await prepareImageUpload(file, "Ảnh đại diện")
        const newKey = `users/avatars/${user.code}.${prepared.ext}`

        await uploadToMinio({
            bucket: MINIO_BUCKET,
            key: newKey,
            buffer: prepared.buffer,
            contentType: prepared.contentType,
        })

        uploadedKey = newKey

        await db("users")
            .where({ id: userId })
            .update({
                avatar_object_key: newKey,
                updated_at: db.fn.now(),
            })

        let avatarUrl: string | null = null

        try {
            avatarUrl = await presignGetObject(MINIO_BUCKET, newKey)
        } catch {
            avatarUrl = null
        }

        return res.json({
            message: "Cập nhật ảnh đại diện thành công",
            avatarObjectKey: newKey,
            avatarUrl,
        })
    } catch (err) {
        if (uploadedKey) {
            try {
                await deleteObject({
                    bucket: MINIO_BUCKET,
                    key: uploadedKey,
                })
            } catch {
            }
        }

        console.error("updateAvatarHandler error", err)
        return res.status(500).json({ message: "Cập nhật ảnh đại diện thất bại" })
    }
}
