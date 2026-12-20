import { Request, Response } from "express"
import { z } from "zod"
import {
    Me,
    validateListingAndAgent,
    zodErrorsToFieldErrors,
} from "./shared"
import { db } from "../../../config/db"
import { getListingNightItemsExclusive, sumListingPricingItems } from "../../../lib/calendar"

const BookingRequestSchema = z
    .object({
        dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),

        guestName: z.string().trim().min(1, "Vui lòng nhập tên khách").max(150),
        guestPhone: z.string().trim().min(1, "Vui lòng nhập số điện thoại khách").max(50),
        guestCount: z.coerce
            .number()
            .int("Số người phải là số nguyên")
            .positive("Số người phải lớn hơn 0"),

        totalPrice: z.coerce.number(),
        depositPercent: z.coerce.number(),
        depositAmount: z.coerce.number(),

        note: z.string().trim().max(500).optional(),
        confirmPriceChange: z.coerce.boolean().optional(),
    })
    .superRefine((v, ctx) => {
        if (v.dateFrom >= v.dateTo) {
            ctx.addIssue({
                code: "custom",
                path: ["dateTo"],
                message: "Ngày trả nhà phải lớn hơn ngày nhận nhà",
            })
        }
    })

type BookingDepositRow = {
    booking_deposit_percent: number | null
}

type InventoryRow = {
    id: number
    inventory_date: string | Date
    status: string | null
    ref_type: string | null
    ref_id: number | null
    hold_until: string | Date | null
    is_usable: number
}

function roundMoney(v: number) {
    return Math.round(Number(v || 0))
}

function isMoneyDifferent(a: number, b: number) {
    return roundMoney(a) !== roundMoney(b)
}

function toYmd(value: string | Date): string {
    if (typeof value === "string") {
        return value.slice(0, 10)
    }

    return new Date(value).toISOString().slice(0, 10)
}

export async function submitBookingRequestHandler(req: Request, res: Response) {
    const me = (req as any).user as Me | undefined

    if (!me?.code) {
        return res.status(401).json({ message: "Bạn chưa đăng nhập" })
    }

    const listingId = Number(req.params.listingId)
    if (!Number.isFinite(listingId) || listingId <= 0) {
        return res.status(400).json({ message: "ID nhà không hợp lệ" })
    }

    const parsed = BookingRequestSchema.safeParse(req.body)
    if (!parsed.success) {
        return res.status(400).json({
            errors: zodErrorsToFieldErrors(parsed.error.issues),
        })
    }

    const body = parsed.data

    try {
        const result = await db.transaction(async (trx) => {
            const check = await validateListingAndAgent(trx, listingId, me.code)
            if (!check.ok) {
                return {
                    ok: false as const,
                    status: check.status,
                    body: { message: check.message },
                }
            }

            const inventoryRows = await trx("inventory_nights")
                .select(
                    "id",
                    "inventory_date",
                    "status",
                    "ref_type",
                    "ref_id",
                    "hold_until",
                    trx.raw(`
                        CASE
                            WHEN status = 'AVAILABLE' THEN 1
                            WHEN status = 'HOLD' AND hold_until IS NOT NULL AND hold_until < NOW() THEN 1
                            ELSE 0
                        END AS is_usable
                    `)
                )
                .where("listing_id", listingId)
                .andWhere("inventory_date", ">=", body.dateFrom)
                .andWhere("inventory_date", "<", body.dateTo)
                .forUpdate() as InventoryRow[]

            const rows = inventoryRows.map((row) => ({
                ...row,
                inventory_date: toYmd(row.inventory_date),
                hold_until:
                    row.hold_until instanceof Date
                        ? row.hold_until.toISOString()
                        : row.hold_until,
            }))

            if (!rows.length) {
                return {
                    ok: false as const,
                    status: 400,
                    body: {
                        message: "Không tìm thấy dữ liệu trạng thái cho khoảng ngày đã chọn",
                    },
                }
            }

            const expectedNights = Math.floor(
                (new Date(`${body.dateTo}T00:00:00Z`).getTime() -
                    new Date(`${body.dateFrom}T00:00:00Z`).getTime()) /
                86400000
            )

            if (rows.length !== expectedNights) {
                return {
                    ok: false as const,
                    status: 400,
                    body: {
                        message: "Dữ liệu trạng thái của khoảng ngày đã chọn chưa đầy đủ",
                    },
                }
            }

            const blockedRows = rows.filter((r) => Number(r.is_usable) !== 1)

            if (blockedRows.length > 0) {
                return {
                    ok: false as const,
                    status: 409,
                    body: {
                        code: "AVAILABILITY_CHANGED",
                        message: "Một hoặc nhiều ngày không còn trống",
                        unavailableDates: blockedRows.map((r) => ({
                            date: r.inventory_date,
                            status: r.status,
                            refType: r.ref_type,
                            refId: r.ref_id,
                            holdUntil: r.hold_until,
                        })),
                    },
                }
            }

            const pricingItems = await getListingNightItemsExclusive(
                trx,
                listingId,
                body.dateFrom,
                body.dateTo
            )

            const systemTotalPrice = sumListingPricingItems(pricingItems)

            const listingRow = await trx("listings")
                .select("booking_deposit_percent")
                .where({ id: listingId })
                .first() as BookingDepositRow | undefined

            const rawDepositPercent = Number(listingRow?.booking_deposit_percent ?? 0)
            const systemDepositPercent = Number.isFinite(rawDepositPercent) ? rawDepositPercent : 0
            const systemDepositAmount = roundMoney(
                (systemTotalPrice * systemDepositPercent) / 100
            )

            const inputTotalPrice = roundMoney(body.totalPrice)
            const inputDepositAmount = roundMoney(body.depositAmount)
            const inputDepositPercent = Number(body.depositPercent ?? 0)

            const totalChanged = isMoneyDifferent(inputTotalPrice, systemTotalPrice)
            const depositChanged = isMoneyDifferent(inputDepositAmount, systemDepositAmount)
            const depositPercentChanged =
                Number(inputDepositPercent.toFixed(4)) !==
                Number(systemDepositPercent.toFixed(4))

            if ((totalChanged || depositChanged || depositPercentChanged) && !body.confirmPriceChange) {
                return {
                    ok: false as const,
                    status: 409,
                    body: {
                        code: "PRICE_CHANGED",
                        message: "Giá hoặc khoản cọc đã thay đổi, vui lòng xác nhận lại",
                        data: {
                            input: {
                                totalPrice: inputTotalPrice,
                                depositAmount: inputDepositAmount,
                                depositPercent: inputDepositPercent,
                            },
                            current: {
                                totalPrice: systemTotalPrice,
                                depositAmount: systemDepositAmount,
                                depositPercent: systemDepositPercent,
                            },
                            changedFields: {
                                totalPrice: totalChanged,
                                depositAmount: depositChanged,
                                depositPercent: depositPercentChanged,
                            },
                        },
                    },
                }
            }

            const insertedRows = await trx("agent_requests")
                .insert({
                    listing_id: listingId,
                    agent_user_code: me.code,
                    request_type: "BOOKING",
                    date_from: body.dateFrom,
                    date_to: body.dateTo,
                    guest_name: body.guestName,
                    guest_phone: body.guestPhone,
                    guest_count: body.guestCount,
                    total_price: systemTotalPrice,
                    deposit_amount: systemDepositAmount,
                    note: body.note ?? null,
                    status: "PENDING",
                })
                .returning<{ id: number }[]>("id")

            const requestId = Number(insertedRows[0]?.id)
            if (!requestId) {
                return {
                    ok: false as const,
                    status: 500,
                    body: { message: "Không tạo được yêu cầu đặt phòng" },
                }
            }

            const holdUntilDate = new Date(Date.now() + 24 * 3600 * 1000)
            const holdUntil = holdUntilDate.toISOString()

            const affectedRows = await trx("inventory_nights")
                .where("listing_id", listingId)
                .andWhere("inventory_date", ">=", body.dateFrom)
                .andWhere("inventory_date", "<", body.dateTo)
                .andWhere((qb) => {
                    qb.where("status", "AVAILABLE")
                        .orWhere((sub) => {
                            sub.where("status", "HOLD")
                                .whereNotNull("hold_until")
                                .where("hold_until", "<", trx.fn.now())
                        })
                })
                .update({
                    status: "HOLD",
                    ref_type: "HOLD",
                    ref_id: requestId,
                    hold_until: holdUntilDate,
                    updated_at: trx.fn.now(),
                })

            if (Number(affectedRows) !== rows.length) {
                return {
                    ok: false as const,
                    status: 409,
                    body: {
                        code: "AVAILABILITY_CHANGED",
                        message: "Một hoặc nhiều ngày không còn trống",
                    },
                }
            }

            return {
                ok: true as const,
                status: 201,
                body: {
                    id: requestId,
                    listingId,
                    requestType: "BOOKING",
                    status: "PENDING",
                    dateFrom: body.dateFrom,
                    dateTo: body.dateTo,
                    guestCount: body.guestCount,
                    totalPrice: systemTotalPrice,
                    depositPercent: systemDepositPercent,
                    depositAmount: systemDepositAmount,
                    holdUntil,
                    message: "Gửi yêu cầu đặt phòng thành công, các ngày đã được giữ tạm trong 24 giờ",
                },
            }
        })

        return res.status(result.status).json(result.body)
    } catch (err) {
        console.error("submitBookingRequestHandler error:", err)
        return res.status(500).json({ message: "Lỗi hệ thống" })
    }
}