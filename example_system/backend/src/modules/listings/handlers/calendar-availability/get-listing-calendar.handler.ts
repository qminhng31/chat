import { Response } from "express"
import { db } from "../../../../config/db"
import { AuthedRequest } from "../../../../lib/auth"
import { isValidYmd, parseYmdUtcMs } from "../../../../lib/date-vn"
import { getListingNightItemsInclusive } from "../../../../lib/calendar"

export async function getListingCalendarHandler(req: AuthedRequest, res: Response) {
  const listingId = Number(req.params.listingId)
  const from = String(req.query.from || "")
  const to = String(req.query.to || "")

  if (!Number.isFinite(listingId) || listingId <= 0) {
    return res.status(400).json({ message: "listingId không hợp lệ" })
  }

  if (!isValidYmd(from) || !isValidYmd(to) || from > to) {
    return res.status(400).json({ message: "from/to không hợp lệ (YYYY-MM-DD) hoặc from > to" })
  }

  if (parseYmdUtcMs(from) == null || parseYmdUtcMs(to) == null) {
    return res.status(400).json({ message: "from/to không hợp lệ (ngày không tồn tại)" })
  }

  const user = req.user
  if (!user) {
    return res.status(401).json({ message: "Bạn chưa đăng nhập" })
  }

  const actorCode = String(user.code || "").trim()
  if (!actorCode) {
    return res.status(401).json({ message: "Bạn chưa đăng nhập" })
  }

  try {
    const listing = await db("listings")
      .select("id", "host_user_code")
      .where({ id: listingId })
      .first()

    if (!listing) {
      return res.status(404).json({ message: "Không tìm thấy nhà" })
    }

    const actor = await db("users")
      .select("role")
      .where({ code: actorCode })
      .first()

    const isAdmin = String(actor?.role || "").toUpperCase() === "ADMIN"
    const isHost = String(listing.host_user_code || "") === actorCode

    let isMemberAllowed = false
    if (!isAdmin && !isHost) {
      const mem = await db("listing_members")
        .select("role", "status")
        .where({
          listing_id: listingId,
          user_code: actorCode,
          status: "ACTIVE",
        })
        .first()

      const memRole = String(mem?.role || "").toUpperCase()
      isMemberAllowed = memRole === "MANAGER" || memRole === "AGENT"
    }

    if (!isAdmin && !isHost && !isMemberAllowed) {
      return res.status(403).json({ message: "Bạn không có quyền xem lịch của nhà này" })
    }

    const items = await getListingNightItemsInclusive(db, listingId, from, to)

    return res.json({ listingId, from, to, items })
  } catch (err) {
    console.error("[getListingCalendarHandler] error:", err)
    return res.status(500).json({ message: "Lỗi hệ thống" })
  }
}