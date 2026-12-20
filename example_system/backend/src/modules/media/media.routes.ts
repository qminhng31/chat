import { Router } from "express";
import { requireAuth, AuthedRequest } from "../../lib/auth";
import { presignGetObject } from "../../lib/minio";

const router = Router();

router.get("/presign", requireAuth, async (req: AuthedRequest, res) => {
  const key = String(req.query.key || "").trim();

  if (!key) {
    return res.status(400).json({ message: "Thiếu key" });
  }

  // security check
  if (!key.startsWith("listings/")) {
    return res.status(403).json({ message: "Không có quyền truy cập file" });
  }

  try {
    const bucket = process.env.MINIO_BUCKET as string;

    const url = await presignGetObject(bucket, key, 300);

    return res.json({
      url,
      expiresSeconds: 300,
    });
  } catch (err) {
    console.error("[presign] error:", err);

    return res.status(500).json({
      message: "Không thể tạo link truy cập file",
    });
  }
});

export default router;