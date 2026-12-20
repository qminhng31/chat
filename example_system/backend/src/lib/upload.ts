import multer from "multer"
import convert from "heic-convert"

export const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
})

export type PreparedImageUpload = {
  buffer: Buffer
  contentType: string
  ext: "jpg" | "png"
}

export function requireImage(file: Express.Multer.File, label: string) {
  const allowed = [
    "image/jpeg",
    "image/png",
    "image/heic",
    "image/heif",
  ]

  if (!allowed.includes(file.mimetype)) {
    throw new Error(`${label} chỉ chấp nhận ảnh JPG, PNG hoặc HEIC`)
  }
}

export async function prepareImageUpload(
  file: Express.Multer.File,
  label: string
): Promise<PreparedImageUpload> {
  requireImage(file, label)

  if (file.mimetype === "image/jpeg") {
    return {
      buffer: file.buffer,
      contentType: "image/jpeg",
      ext: "jpg",
    }
  }

  if (file.mimetype === "image/png") {
    return {
      buffer: file.buffer,
      contentType: "image/png",
      ext: "png",
    }
  }

  if (file.mimetype === "image/heic" || file.mimetype === "image/heif") {
    const output = await convert({
      buffer: file.buffer,
      format: "JPEG",
      quality: 0.9,
    })

    return {
      buffer: Buffer.from(output),
      contentType: "image/jpeg",
      ext: "jpg",
    }
  }

  throw new Error("Định dạng ảnh không hợp lệ, chỉ chấp nhận JPG/PNG/HEIC")
}

export function buildImageObjectKey(prefix = "uploads", ext: "jpg" | "png") {
  const random = Math.random().toString(36).slice(2)
  return `${prefix}/${Date.now()}-${random}.${ext}`
}