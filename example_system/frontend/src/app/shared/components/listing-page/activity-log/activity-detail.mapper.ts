import { ActivityDetailLine } from "../../../../services/listings.service"

export type ActivityLike = {
    action: string
    detail?: string | null
}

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

function getPayload(row: ActivityLike) {
    return safeParse(row.detail)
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

function weekdayLabel(d: number) {
    switch (d) {
        case 1: return "Thứ 2"
        case 2: return "Thứ 3"
        case 3: return "Thứ 4"
        case 4: return "Thứ 5"
        case 5: return "Thứ 6"
        case 6: return "Thứ 7"
        case 7: return "Chủ nhật"
        default: return `Ngày ${d}`
    }
}

function parseWeekdayPrices(p: any): Record<string, any> | null {
    if (!p) return null
    if (typeof p === "object") return p
    const parsed = safeParse(p)
    return parsed && typeof parsed === "object" ? parsed : null
}

const PERM_LABEL: Record<string, string> = {
    canManageCalendar: "Đặt/khóa lịch",
    canOverrideConflict: "Xử lí xung đột lịch",
    canSetPrice: "Quản lý giá",
    canManageBookingRequests: "Xử lý yêu cầu đặt lịch",
    canManageHoldRequests: "Xử lý yêu cầu giữ lịch",
    canManageAgents: "Thêm/xóa môi giới",
}

export function mapActivityDetail(row: ActivityLike): ActivityDetailLine[] {
    const action = String(row.action || "").toUpperCase()
    const p = getPayload(row)
    const fallback = String(row.detail ?? "").trim()

    const lines: ActivityDetailLine[] = []

    const push = (level: number, text: string, extra?: Partial<ActivityDetailLine>) => {
        lines.push({
            text,
            level: Math.floor(Number(level) || 0),
            ...(extra || {}),
        })
    }

    const pushSection = (title: string) => push(0, title)

    if (action === "ADD_LISTING") {
        pushSection("Thông tin cơ bản")
        push(1, `Tên nhà: ${code(p?.name)}`)
        push(1, "Ảnh đại diện:")
        push(-1, `${code(p?.primaryImageObjectKey)}`)
        push(1, `Địa chỉ: ${code(p?.address)}`)
        if (p?.locationLink) {
            push(1, `Link vị trí: ${code(p?.locationLink)}`)
        }
        push(1, `Chủ nhà: ${code(p?.hostUserCode)}`)
        push(1, `Người liên hệ: ${code(p?.contactUserCode)}`)

        pushSection("Thông tin nhà")
        push(1, `Sức chứa: ${fmtNumber(p?.capacity)}`)
        push(1, `Số chỗ đỗ xe: ${fmtNumber(p?.parkingSlotCount)}`)
        push(1, `Số phòng ngủ: ${fmtNumber(p?.bedroomCount)}`)
        push(1, `Số nhà vệ sinh: ${fmtNumber(p?.bathroomCount)}`)
        if (p?.bedroomConfig) {
            push(1, `Cấu hình phòng ngủ:\n${code(p?.bedroomConfig)}`)
        }
        push(1, `Có hồ bơi: ${fmtBool(p?.hasSwimmingPool)}`)
        push(1, `Có bếp: ${fmtBool(p?.hasKitchen)}`)
        push(1, `Có đồ dùng nhà bếp: ${fmtBool(p?.hasKitchenUtensils)}`)
        push(1, `Có dụng cụ ăn uống: ${fmtBool(p?.hasDiningUtensils)}`)
        push(1, `Có máy giặt: ${fmtBool(p?.hasWashingMachine)}`)
        push(1, `Cho phép thú cưng: ${fmtBool(p?.allowsPets)}`)
        if (p?.note) {
            push(1, `Thông tin thêm:\n${code(p?.note)}`)
        }

        pushSection("Thời gian và giới hạn")
        push(1, `Giờ nhận phòng: ${code(p?.checkInTime)}`)
        push(1, `Giờ trả phòng: ${code(p?.checkOutTime)}`)
        push(1, `Số đêm tối thiểu: ${fmtNumber(p?.minimumNights)}`)
        push(1, `Số đêm tối đa: ${fmtNumber(p?.maximumNights)}`)

        pushSection("Thanh toán")
        const pay = String(p?.paymentType ?? "").toUpperCase()
        const payLabel = pay === "AUTO" ? "Tự động" : pay === "MANUAL" ? "Thủ công" : code(p?.paymentType)
        push(1, `Hình thức thanh toán: ${payLabel}`)
        if (p?.paymentInfoImageObjectKey) {
            push(1, "Ảnh thông tin thanh toán:")
            push(-1, `${code(p?.paymentInfoImageObjectKey)}`)
        }
        push(1, `Thông tin thanh toán:\n${code(p?.paymentInfo)}`)
        push(1, `Mức cọc đặt lịch: ${fmtNumber(p?.bookingDepositPercent)}%`)
        push(1, `Mức cọc giữ lịch: ${fmtNumber(p?.holdDepositPercent)}%`)
        push(1, `Mức hoa hồng mặc định: ${fmtNumber(p?.defaultCommissionPercent)}%`)

        const weekdayPrices =
            parseWeekdayPrices(p?.defaultWeekdayPrices) ||
            parseWeekdayPrices(p?.weekdayPrices) ||
            null

        if (weekdayPrices) {
            pushSection("Giá mặc định")
            for (let d = 1; d <= 7; d++) {
                const v = weekdayPrices[String(d)]
                if (v !== undefined && v !== null && String(v).trim() !== "") {
                    push(1, `${weekdayLabel(d)}: ${fmtNumber(v)}đ`)
                }
            }
        }

        return lines
    }

    if (action === "UPDATE_LISTING_INFO") {
        const patch = (p && typeof p === "object") ? p : null

        if (!patch) {
            push(0, "Thay đổi:")
            push(1, "—")
            return lines
        }

        const has = (k: string) =>
            Object.prototype.hasOwnProperty.call(patch, k)

        const basicChanged =
            has("name") ||
            has("primaryImageObjectKey") ||
            has("removedCoverImage") ||
            has("address") ||
            has("locationLink") ||
            has("hostUserCode") ||
            has("contactUserCode")

        const listingInfoChanged =
            has("capacity") ||
            has("parkingSlotCount") ||
            has("bedroomCount") ||
            has("bathroomCount") ||
            has("bedroomConfig") ||
            has("hasSwimmingPool") ||
            has("hasKitchen") ||
            has("hasKitchenUtensils") ||
            has("hasDiningUtensils") ||
            has("hasWashingMachine") ||
            has("allowsPets") ||
            has("note")

        const timeLimitChanged =
            has("checkInTime") ||
            has("checkOutTime") ||
            has("minimumNights") ||
            has("maximumNights")

        const paymentChanged =
            has("paymentType") ||
            has("paymentInfoImageObjectKey") ||
            has("removedPaymentImage") ||
            has("paymentInfo") ||
            has("bookingDepositPercent") ||
            has("holdDepositPercent") ||
            has("defaultCommissionPercent")

        const defaultPriceChanged =
            has("defaultWeekdayPrices") ||
            has("weekdayPrices")

        if (!basicChanged && !listingInfoChanged && !timeLimitChanged && !paymentChanged && !defaultPriceChanged) {
            push(0, "Thay đổi:")
            push(1, "—")
            return lines
        }

        if (basicChanged) {
            pushSection("Thông tin cơ bản")

            if (has("name")) {
                push(1, `Tên nhà: ${code((patch as any).name)}`)
            }

            if (has("primaryImageObjectKey")) {
                push(1, "Ảnh đại diện:")
                push(-1, `${code((patch as any).primaryImageObjectKey)}`)
            } else if (has("removedCoverImage") && !!(patch as any).removedCoverImage) {
                push(1, "Xóa ảnh đại diện")
            }

            if (has("address")) {
                push(1, `Địa chỉ: ${code((patch as any).address)}`)
            }

            if (has("locationLink")) {
                const v = (patch as any).locationLink
                if (!v) {
                    push(1, "Xóa link vị trí")
                } else {
                    push(1, `Link vị trí: ${code(v)}`)
                }
            }

            if (has("hostUserCode")) {
                push(1, `Chủ nhà: ${code((patch as any).hostUserCode)}`)
            }

            if (has("contactUserCode")) {
                push(1, `Người liên hệ: ${code((patch as any).contactUserCode)}`)
            }
        }

        if (listingInfoChanged) {
            pushSection("Thông tin nhà")

            if (has("capacity")) {
                push(1, `Sức chứa: ${fmtNumber((patch as any).capacity)}`)
            }

            if (has("parkingSlotCount")) {
                push(1, `Số chỗ đỗ xe: ${fmtNumber((patch as any).parkingSlotCount)}`)
            }

            if (has("bedroomCount")) {
                push(1, `Số phòng ngủ: ${fmtNumber((patch as any).bedroomCount)}`)
            }

            if (has("bathroomCount")) {
                push(1, `Số nhà vệ sinh: ${fmtNumber((patch as any).bathroomCount)}`)
            }

            if (has("bedroomConfig")) {
                const v = (patch as any).bedroomConfig
                if (!v) {
                    push(1, "Xóa cấu hình phòng ngủ")
                } else {
                    push(1, `Cấu hình phòng ngủ:\n${code(v)}`)
                }
            }

            if (has("hasSwimmingPool")) {
                push(1, `Có hồ bơi: ${fmtBool((patch as any).hasSwimmingPool)}`)
            }

            if (has("hasKitchen")) {
                push(1, `Có bếp: ${fmtBool((patch as any).hasKitchen)}`)
            }

            if (has("hasKitchenUtensils")) {
                push(1, `Có đồ dùng nhà bếp: ${fmtBool((patch as any).hasKitchenUtensils)}`)
            }

            if (has("hasDiningUtensils")) {
                push(1, `Có dụng cụ ăn uống: ${fmtBool((patch as any).hasDiningUtensils)}`)
            }

            if (has("hasWashingMachine")) {
                push(1, `Có máy giặt: ${fmtBool((patch as any).hasWashingMachine)}`)
            }

            if (has("allowsPets")) {
                push(1, `Cho phép thú cưng: ${fmtBool((patch as any).allowsPets)}`)
            }

            if (has("note")) {
                const v = (patch as any).note
                if (!v) {
                    push(1, "Xóa thông tin thêm")
                } else {
                    push(1, `Thông tin thêm:\n${code(v)}`)
                }
            }
        }

        if (timeLimitChanged) {
            pushSection("Thời gian và giới hạn")

            if (has("checkInTime")) {
                push(1, `Giờ nhận phòng: ${code((patch as any).checkInTime)}`)
            }

            if (has("checkOutTime")) {
                push(1, `Giờ trả phòng: ${code((patch as any).checkOutTime)}`)
            }

            if (has("minimumNights")) {
                push(1, `Số đêm tối thiểu: ${fmtNumber((patch as any).minimumNights)}`)
            }

            if (has("maximumNights")) {
                push(1, `Số đêm tối đa: ${fmtNumber((patch as any).maximumNights)}`)
            }
        }

        if (paymentChanged) {
            pushSection("Thanh toán")

            if (has("paymentType")) {
                const pay = String((patch as any).paymentType ?? "").toUpperCase()
                const payLabel =
                    pay === "AUTO" ? "Tự động" :
                        pay === "MANUAL" ? "Thủ công" :
                            code((patch as any).paymentType)

                push(1, `Hình thức thanh toán: ${payLabel}`)
            }

            if (has("paymentInfoImageObjectKey")) {
                push(1, "Ảnh thông tin thanh toán:")
                push(-1, `${code((patch as any).paymentInfoImageObjectKey)}`)
            } else if (has("removedPaymentImage") && !!(patch as any).removedPaymentImage) {
                push(1, "Xóa ảnh thông tin thanh toán")
            }

            if (has("paymentInfo")) {
                const v = (patch as any).paymentInfo
                push(1, `Thông tin thanh toán:\n${code(v)}`)
            }

            if (has("bookingDepositPercent")) {
                push(1, `Mức cọc đặt lịch: ${fmtNumber((patch as any).bookingDepositPercent)}%`)
            }

            if (has("holdDepositPercent")) {
                push(1, `Mức cọc giữ lịch: ${fmtNumber((patch as any).holdDepositPercent)}%`)
            }

            if (has("defaultCommissionPercent")) {
                push(1, `Mức hoa hồng mặc định: ${fmtNumber((patch as any).defaultCommissionPercent)}%`)
            }
        }

        if (defaultPriceChanged) {
            const weekdayPrices =
                parseWeekdayPrices((patch as any).defaultWeekdayPrices) ||
                parseWeekdayPrices((patch as any).weekdayPrices) ||
                null

            pushSection("Giá mặc định")

            if (!weekdayPrices) {
                push(1, "—")
                return lines
            }

            for (let d = 1; d <= 7; d++) {
                const v = weekdayPrices[String(d)]
                if (v !== undefined && v !== null && String(v).trim() !== "") {
                    push(1, `${weekdayLabel(d)}: ${fmtNumber(v)}đ`)
                }
            }
        }

        return lines
    }

    const targetCode = code(p?.targetUserCode)
    const targetName = code(p?.targetFullName)

    if (action === "UPDATE_MANAGER_PERMISSIONS") {
        push(0, `Mã người dùng: ${targetCode}`)
        push(0, `Họ và tên: ${targetName}`)

        const patch = p?.permissionsPatch
        const after = p?.permissionsAfter

        push(0, "Thay đổi:")

        if (!patch || typeof patch !== "object") {
            push(1, "—")
            return lines
        }

        const keys = Object.keys(patch).sort((a, b) => a.localeCompare(b))

        if (!keys.length) {
            push(1, "—")
            return lines
        }

        for (const k of keys) {
            const label = PERM_LABEL[k] ?? k
            const next = !!(after?.[k] ?? patch?.[k])
            push(1, `${label} - ${next ? "Bật" : "Tắt"}`)
        }

        push(0, "Quyền sau khi cập nhật:")
        for (const k of Object.keys(PERM_LABEL)) {
            if (!!after?.[k]) push(1, PERM_LABEL[k])
        }
        if (!Object.keys(PERM_LABEL).some((k) => !!after?.[k])) push(1, "Không có quyền")

        return lines
    }

    if (
        action === "ADD_LISTING_MANAGER" ||
        action === "ADD_LISTING_AGENT" ||
        action === "REMOVE_LISTING_MANAGER" ||
        action === "REMOVE_LISTING_AGENT"
    ) {
        push(0, `Mã người dùng: ${targetCode}`)
        push(0, `Họ và tên: ${targetName}`)
        return lines
    }

    if (action === "UPDATE_DEFAULT_WEEKDAY_PRICES") {
        const patch = parseWeekdayPrices(p?.pricesPatch) || null
        const after = parseWeekdayPrices(p?.pricesAfter) || null

        push(0, "Thay đổi:")

        if (!patch || Object.keys(patch).length === 0) {
            push(1, "—")
        } else {
            for (let d = 1; d <= 7; d++) {
                const k = String(d)
                if (patch[k] !== undefined) {
                    push(1, `${weekdayLabel(d)}: ${fmtNumber(patch[k])}đ`)
                }
            }
        }

        push(0, "Giá sau khi cập nhật:")

        if (!after) {
            push(1, "—")
            return lines
        }

        for (let d = 1; d <= 7; d++) {
            const k = String(d)
            push(1, `${weekdayLabel(d)}: ${fmtNumber(after[k])}đ`)
        }

        return lines
    }

    if (action === "ADD_SEASON_RULE" || action === "DELETE_SEASON_RULE") {
        push(0, `Tên mùa: ${code(p?.name)}`)
        push(0, `Mã mùa: ${code(p?.seasonCode)}`)

        const startDm = code(p?.startDm)
        const endDm = code(p?.endDm)
        push(0, `Thời gian: ${startDm} → ${endDm}`)

        const ym = String(p?.yearMode ?? "").toUpperCase()
        if (ym === "ONE_YEAR") {
            push(0, `Chế độ: Một năm`)
            push(0, `Năm: ${p?.year}`)
        } else if (ym === "FOREVER") {
            push(0, `Chế độ: Mọi năm`)
        } else {
            push(0, `Chế độ năm: ${code(p?.yearMode)}`)
        }

        const weekdayPrices = parseWeekdayPrices(p?.weekdayPrices) || null
        push(0, "Giá:")

        if (!weekdayPrices) {
            push(1, "—")
        } else {
            for (let d = 1; d <= 7; d++) {
                const v = weekdayPrices[String(d)]
                if (v !== undefined && v !== null && String(v).trim() !== "") {
                    push(1, `${weekdayLabel(d)}: ${fmtNumber(v)}đ`)
                }
            }
        }

        return lines
    }

    if (action === "UPDATE_SEASON_RULE") {
        const patch = p?.seasonPatch && typeof p.seasonPatch === "object" ? p.seasonPatch : null
        const after = p?.seasonAfter && typeof p.seasonAfter === "object" ? p.seasonAfter : null

        push(0, "Thay đổi:")

        if (!patch) {
            push(1, "—")
        } else {
            if (Object.prototype.hasOwnProperty.call(patch, "name")) {
                push(1, `Tên mùa: ${code((patch as any).name)}`)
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
                push(1, `Thời gian: ${startDm} → ${endDm}`)
            }

            if (
                Object.prototype.hasOwnProperty.call(patch, "yearMode") ||
                Object.prototype.hasOwnProperty.call(patch, "year")
            ) {
                const hasYM = Object.prototype.hasOwnProperty.call(patch, "yearMode")
                const hasY = Object.prototype.hasOwnProperty.call(patch, "year")

                const ym = hasYM ? String((patch as any).yearMode ?? "").toUpperCase() : ""

                if (hasYM) {
                    if (ym === "ONE_YEAR") push(1, "Chế độ: Một năm")
                    else if (ym === "FOREVER") push(1, "Chế độ: Mọi năm")
                    else push(1, `Chế độ: ${code((patch as any).yearMode)}`)
                }

                if (hasY) {
                    push(1, `Năm: ${code((patch as any).year)}`)
                }
            }

            const wpPatch = (patch as any)?.weekdayPricesPatch
            const wpPatchObj = parseWeekdayPrices(wpPatch)
            if (wpPatchObj && Object.keys(wpPatchObj).length) {
                push(1, "Giá:")
                for (let d = 1; d <= 7; d++) {
                    const k = String(d)
                    if (Object.prototype.hasOwnProperty.call(wpPatchObj, k)) {
                        push(2, `${weekdayLabel(d)}: ${fmtNumber(wpPatchObj[k])}đ`)
                    }
                }
            }
        }

        push(0, "Mùa giá hiện tại:")

        if (!after) {
            push(1, "—")
            return lines
        }

        push(1, `Tên mùa: ${code((after as any)?.name)}`)
        push(1, `Mã mùa: ${code((after as any)?.seasonCode)}`)
        push(1, `Thời gian: ${code((after as any)?.startDm)} → ${code((after as any)?.endDm)}`)

        const ym2 = String((after as any)?.yearMode ?? "").toUpperCase()
        if (ym2 === "ONE_YEAR") {
            push(1, "Chế độ: Một năm")
            push(1, `Năm: ${code((after as any)?.year)}`)
        } else if (ym2 === "FOREVER") {
            push(1, "Chế độ: Mọi năm")
        } else {
            push(1, `Chế độ: ${code((after as any)?.yearMode)}`)
            push(1, `Năm: ${code((after as any)?.year)}`)
        }

        const wpAfterObj = parseWeekdayPrices((after as any)?.weekdayPrices)
        if (wpAfterObj) {
            push(1, "Giá:")
            for (let d = 1; d <= 7; d++) {
                const k = String(d)
                const v = wpAfterObj[k]
                push(2, `${weekdayLabel(d)}: ${v !== undefined ? `${fmtNumber(v)}đ` : "—"}`)
            }
        }

        return lines
    }

    if (p && typeof p === "object") {
        push(0, JSON.stringify(p, null, 2))
        return lines
    }

    push(0, fallback || "—")
    return lines
}