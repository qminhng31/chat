import type { Response } from "express";
import { db } from "../../config/db";
import { AuthedRequest } from "../../lib/auth";
import { presignGetObject } from "../../lib/minio";

const BUCKET = process.env.MINIO_BUCKET!;

export async function getMyProfileHandler(req: AuthedRequest, res: Response) {
  try {
    const userId = req.user?.id

    if (!userId) {
      return res.status(401).json({
        message: "Chưa đăng nhập",
      })
    }

    const u = await db("users")
      .select(
        "code",
        "avatar_object_key as avatarObjectKey",
        "full_name as fullName",
        "email",
        "phone",
        "dob",
        "gender"
      )
      .where({ id: userId })
      .first()

    if (!u) {
      return res.status(404).json({
        message: "Người dùng không tồn tại",
      })
    }

    const phone =
      u.phone.startsWith("+84")
        ? "0" + u.phone.slice(3)
        : u.phone

    let avatarUrl: string | null = null

    if (u.avatarObjectKey) {
      avatarUrl = await presignGetObject(
        BUCKET,
        u.avatarObjectKey,
        300
      )
    }

    return res.json({
      code: u.code,
      avatarUrl,
      fullName: u.fullName,
      email: u.email,
      phone,
      dob: u.dob,
      gender: u.gender,
    })
  } catch {
    return res.status(500).json({
      message: "Không thể lấy thông tin cá nhân",
    })
  }
}

export async function getUserByCodeHandler(req: AuthedRequest, res: Response) {
  try {
    const code = String(req.params.code || "").trim();

    const u = await db("users")
      .select(
        "code",
        "avatar_object_key as avatarObjectKey",
        "full_name as fullName",
        "email",
        "phone"
      )
      .where({ code })
      .first();

    if (!u) {
      return res.status(404).json({ message: "Không tìm thấy người dùng" });
    }

    let phone = u.phone.startsWith('+84') ? "0" + u.phone.slice(3) : u.phone;

    let avatarUrl: string | null = null;

    if (u.avatarObjectKey) {
      avatarUrl = await presignGetObject(
        process.env.MINIO_BUCKET!,
        u.avatarObjectKey,
        300 // 5 phút
      );
    }

    return res.json({
      code: u.code,
      avatarUrl,
      fullName: u.fullName,
      email: u.email,
      phone: phone,
    });
  } catch (e) {
    return res.status(500).json({
      message: "Không thể lấy thông tin người dùng",
    });
  }
}
