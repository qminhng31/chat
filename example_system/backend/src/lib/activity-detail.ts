function safeParse(s: any) {
  if (!s) return null
  if (typeof s === "object") return s
  if (typeof s !== "string") return null
  try {
    return JSON.parse(s)
  } catch {
    return null
  }
}

function code(v: any) {
  return String(v ?? "").trim() || "—"
}

function toNumberOrNull(v: any): number | null {
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function fmtNumber(v: any): string {
  const n = toNumberOrNull(v)
  if (n === null) return code(v)
  try {
    return new Intl.NumberFormat("vi-VN").format(n)
  } catch {
    return String(n)
  }
}

function fmtBool(v: any): string {
  if (v === true) return "Có"
  if (v === false) return "Không"

  const s = String(v ?? "").trim().toLowerCase()
  if (s === "true" || s === "1" || s === "on") return "Có"
  if (s === "false" || s === "0" || s === "off") return "Không"

  return code(v)
}

function parseWeekdayPrices(p: any): Record<string, any> | null {
  if (!p) return null
  if (typeof p === "object") return p
  const parsed = safeParse(p)
  return parsed && typeof parsed === "object" ? parsed : null
}

// ===== permissions pretty =====
const PERM_LABEL: Record<string, string> = {
  canManageCalendar: "Đặt/khóa lịch",
  canOverrideConflict: "Xử lý xung đột lịch",
  canSetPrice: "Quản lý giá",
  canManageBookingRequests: "Xử lý yêu cầu đặt lịch",
  canManageHoldRequests: "Xử lý yêu cầu cọc giữ lịch",
  canManageAgents: "Thêm/xóa môi giới",
}

export function buildDetailTextForSearch(action: string, payloadOrJson: any): string {
  const p = safeParse(payloadOrJson)
  const payload = (p && typeof p === "object") ? p : null

  const out: string[] = []
  const push = (s: string) => out.push(String(s ?? "").trim())

  if (action === "ADD_LISTING") {
    push(code(payload?.name))
    push(code(payload?.address))
    push(code(payload?.hostUserCode))
    push(code(payload?.contactUserCode))

    push(fmtNumber(payload?.capacity))
    push(code(payload?.checkInTime))
    push(code(payload?.checkOutTime))
    push(fmtNumber(payload?.minimumNights))
    push(fmtNumber(payload?.maximumNights))
    push(fmtNumber(payload?.parkingSlotCount))
    push(fmtNumber(payload?.bedroomCount))
    push(fmtNumber(payload?.bathroomCount))
    push(code(payload?.bedroomConfig))
    
    push(fmtBool(payload?.hasSwimmingPool))
    push(fmtBool(payload?.hasKitchen))
    push(fmtBool(payload?.hasKitchenUtensils))
    push(fmtBool(payload?.hasDiningUtensils))
    push(fmtBool(payload?.hasWashingMachine))
    push(fmtBool(payload?.allowsPets))

    push(code(payload?.note))

    const pay = String(payload?.paymentType ?? "").toUpperCase()
    const payLabel = pay === "AUTO" ? "Tự động" : pay === "MANUAL" ? "Thủ công" : code(payload?.paymentType)
    push(payLabel)
    push(code(payload?.paymentInfo))

    push(`${fmtNumber(payload?.bookingDepositPercent)}%`)
    push(`${fmtNumber(payload?.holdDepositPercent)}%`)
    push(`${fmtNumber(payload?.defaultCommissionPercent)}%`)

    const weekdayPrices =
      parseWeekdayPrices(payload?.defaultWeekdayPrices) ||
      parseWeekdayPrices(payload?.weekdayPrices) ||
      null

    if (weekdayPrices) {
      for (let d = 1; d <= 7; d++) {
        const v = weekdayPrices[String(d)]
        if (v !== undefined && v !== null && String(v).trim() !== "") {
          push(`${fmtNumber(v)}đ`)
        }
      }
    }

    return out.filter(Boolean).join("\n") || "—"
  }

  if (action === "UPDATE_LISTING_INFO") {
    const patch = (p && typeof p === "object") ? p : null
    if (!patch) {
      return out.filter(Boolean).join("\n") || "—"
    }

    const has = (k: string) =>
      Object.prototype.hasOwnProperty.call(patch, k)

    const anyChanged =
      has("name") ||
      has("capacity") ||
      has("address") ||
      has("locationLink") ||
      has("hostUserCode") ||
      has("contactUserCode") ||
      has("checkInTime") ||
      has("checkOutTime") ||
      has("minimumNights") ||
      has("maximumNights") ||
      has("bedroomCount") ||
      has("bathroomCount") ||
      has("bedroomConfig") ||
      has("hasSwimmingPool") ||
      has("hasKitchen") ||
      has("hasKitchenUtensils") ||
      has("hasDiningUtensils") ||
      has("hasWashingMachine") ||
      has("allowsPets") ||
      has("parkingSlotCount") ||
      has("note") ||
      has("paymentInfo") ||
      has("bookingDepositPercent") ||
      has("holdDepositPercent") ||
      has("defaultCommissionPercent") ||
      has("removedCoverImage") ||
      has("removedPaymentImage") ||
      has("primaryImageObjectKey") ||
      has("paymentInfoImageObjectKey")

    if (!anyChanged) {
      return out.filter(Boolean).join("\n") || "—"
    }

    if (has("name")) {
      push(code((patch as any).name))
    }

    if (has("address")) {
      push(code((patch as any).address))
    }

    if (has("locationLink")) {
      push(code((patch as any).locationLink))
    }

    if (has("hostUserCode")) {
      push(code((patch as any).hostUserCode))
    }

    if (has("contactUserCode")) {
      push(code((patch as any).contactUserCode))
    }

    if (has("capacity")) {
      push(fmtNumber((patch as any).capacity))
    }

    if (has("checkInTime")) {
      push(code((patch as any).checkInTime))
    }

    if (has("checkOutTime")) {
      push(code((patch as any).checkOutTime))
    }

    if (has("minimumNights")) {
      push(fmtNumber((patch as any).minimumNights))
    }

    if (has("maximumNights")) {
      push(fmtNumber((patch as any).maximumNights))
    }

    if (has("parkingSlotCount")) {
      push(fmtNumber((patch as any).parkingSlotCount))
    }

    if (has("bedroomCount")) {
      push(fmtNumber((patch as any).bedroomCount))
    }

    if (has("bathroomCount")) {
      push(fmtNumber((patch as any).bathroomCount))
    }

    if (has("bedroomConfig")) {
      push(code((patch as any).bedroomConfig))
    }

    if (has("hasKitchen")) {
      push(fmtBool((patch as any).hasKitchen))
    }

    if (has("hasKitchenUtensils")) {
      push(fmtBool((patch as any).hasKitchenUtensils))
    }

    if (has("hasDiningUtensils")) {
      push(fmtBool((patch as any).hasDiningUtensils))
    }

    if (has("hasSwimmingPool")) {
      push(fmtBool((patch as any).hasSwimmingPool))
    }

    if (has("allowsPets")) {
      push(fmtBool((patch as any).allowsPets))
    }

    if (has("note")) {
      push(code((patch as any).note))
    }

    if (has("paymentInfo")) {
      push(code((patch as any).paymentInfo))
    }

    if (has("bookingDepositPercent")) {
      push(`${fmtNumber((patch as any).bookingDepositPercent)}%`)
    }

    if (has("holdDepositPercent")) {
      push(`${fmtNumber((patch as any).holdDepositPercent)}%`)
    }

    if (has("defaultCommissionPercent")) {
      push(`${fmtNumber((patch as any).defaultCommissionPercent)}%`)
    }

    return out.filter(Boolean).join("\n") || "—"
  }

  const targetCode = code(payload?.targetUserCode)
  const targetName = code(payload?.targetFullName)

  if (action === "UPDATE_MANAGER_PERMISSIONS") {
    push(targetCode)
    push(targetName)

    const patch = p?.permissionsPatch
    const after = p?.permissionsAfter

    if (!patch || typeof patch !== "object") {
      return out.filter(Boolean).join("\n") || "—"
    }

    const keys = Object.keys(patch).sort((a, b) => a.localeCompare(b))

    if (!keys.length) {
      return out.filter(Boolean).join("\n") || "—"
    }

    for (const k of keys) {
      const label = PERM_LABEL[k] ?? k
      const next = !!(after?.[k] ?? patch?.[k])
      push(`${label} - ${next ? "Bật" : "Tắt"}`)
    }

    return out.filter(Boolean).join("\n") || "—"
  }

  if (
    action === "ADD_LISTING_MANAGER" ||
    action === "ADD_LISTING_AGENT" ||
    action === "REMOVE_LISTING_MANAGER" ||
    action === "REMOVE_LISTING_AGENT"
  ) {
    push(targetCode)
    push(targetName)
    return out.filter(Boolean).join("\n") || "—"
  }

  if (action === "UPDATE_DEFAULT_WEEKDAY_PRICES") {
    const patch = parseWeekdayPrices(p?.pricesPatch) || null

    if (patch && Object.keys(patch).length !== 0) {
      for (let d = 1; d <= 7; d++) {
        const k = String(d)
        if (patch[k] !== undefined) {
          push(`${fmtNumber(patch[k])}đ`)
        }
      }
    }

    return out.filter(Boolean).join("\n") || "—"
  }

  if (action === "ADD_SEASON_RULE" || action === "DELETE_SEASON_RULE") {
    push(code(payload?.name))
    push(code(payload?.seasonCode))

    const startDm = code(payload?.startDm)
    const endDm = code(payload?.endDm)
    push(`${startDm} → ${endDm}`)

    const ym = String(payload?.yearMode ?? "").toUpperCase()
    if (ym === "ONE_YEAR") {
      push("Một năm")
      push(`Năm: ${fmtNumber(payload?.year)}`)
    } else if (ym === "FOREVER") {
      push("Mọi năm")
    }

    const weekdayPrices = parseWeekdayPrices(payload?.weekdayPrices) || null

    if (!weekdayPrices) {
      push("—")
      return out.filter(Boolean).join("\n") || "—"
    }

    for (let d = 1; d <= 7; d++) {
      const v = weekdayPrices[String(d)]
      if (v !== undefined && v !== null && String(v).trim() !== "") {
        push(`${fmtNumber(v)}đ`)
      }
    }

    return out.filter(Boolean).join("\n") || "—"
  }

  if (action === "UPDATE_SEASON_RULE") {
    const patch = p?.seasonPatch && typeof p.seasonPatch === "object" ? p.seasonPatch : null

    if (patch) {
      if (Object.prototype.hasOwnProperty.call(patch, "name")) {
        push(code((patch as any).name))
      }

      if (
        Object.prototype.hasOwnProperty.call(patch, "startDm") ||
        Object.prototype.hasOwnProperty.call(patch, "endDm")
      ) {
        const startDm = Object.prototype.hasOwnProperty.call(patch, "startDm")
          ? code((patch as any).startDm)
          : "—"
        const endDm = Object.prototype.hasOwnProperty.call(patch, "endDm")
          ? code((patch as any).endDm)
          : "—"
        push(`${startDm} → ${endDm}`)
      }

      if (
        Object.prototype.hasOwnProperty.call(patch, "yearMode") ||
        Object.prototype.hasOwnProperty.call(patch, "year")
      ) {
        const hasYM = Object.prototype.hasOwnProperty.call(patch, "yearMode")
        const hasY = Object.prototype.hasOwnProperty.call(patch, "year")

        const ym = hasYM ? String((patch as any).yearMode ?? "").toUpperCase() : ""

        if (hasYM) {
          if (ym === "ONE_YEAR") push("Một năm")
          else if (ym === "FOREVER") push("Mọi năm")
          else push(`${code((patch as any).yearMode)}`)
        }

        if (hasY) {
          push(code((patch as any).year))
        }
      }

      const wpPatch = (patch as any)?.weekdayPricesPatch
      const wpPatchObj = parseWeekdayPrices(wpPatch)
      if (wpPatchObj && Object.keys(wpPatchObj).length) {
        for (let d = 1; d <= 7; d++) {
          const k = String(d)
          if (Object.prototype.hasOwnProperty.call(wpPatchObj, k)) {
            push(`${fmtNumber(wpPatchObj[k])}đ`)
          }
        }
      }
    }

    return out.filter(Boolean).join("\n") || "—"
  }

  // ===== fallback =====
  if (payload && typeof payload === "object") {
    return JSON.stringify(payload)
  }

  return String(payloadOrJson ?? "").trim() || "—"
}