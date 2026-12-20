import { Request, Response } from "express"
import { db } from "../../../../config/db"

export async function adminGetListingsHandler(req: Request, res: Response) {
  try {
    const q = String(req.query.q ?? "").trim()

    const baseQuery = db("listings as l")

    if (q) {
      baseQuery.where((qb) => {
        qb.whereRaw("CAST(l.id AS TEXT) ILIKE ?", [`%${q}%`])
          .orWhere("l.name", "ilike", `%${q}%`)
          .orWhere("l.address", "ilike", `%${q}%`)
          .orWhere("l.status", "ilike", `%${q}%`)
      })
    }

    const rows = await baseQuery
      .select(
        "l.id",
        "l.name",
        "l.address",
        "l.status",
        "l.primary_image_object_key",
        "l.created_at",
        "l.updated_at",
        "l.host_user_code",
        "l.payment_type"
      )
      .orderBy("l.id", "desc")

    const items = rows.map((row) => ({
      id: row.id,
      name: row.name,
      address: row.address,
      status: row.status,
      primaryImageObjectKey: row.primary_image_object_key,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      hostUserCode: row.host_user_code,
      paymentType: row.payment_type,
    }))

    return res.json({
      items,
      total: items.length,
    })
  } catch (err: any) {
    console.error("listListingsHandler error:", err)
    return res.status(500).json({
      message: "Không tải được danh sách nhà",
      debug: err?.message || String(err),
    })
  }
}