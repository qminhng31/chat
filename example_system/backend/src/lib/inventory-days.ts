import type { Knex } from "knex"
import { addDaysYmd, vnTodayYmd } from "./date-vn"

type EnsureHorizonOptions = {
    listingId?: number      // có thì chạy 1 nhà, không thì chạy tất cả
    numberOfDays?: number    // mặc định 365
}

type EnsureHorizonResult = {
    horizonTo: string       // YYYY-MM-DD
    listingsProcessed: number
    rowsInserted: number
}

export async function ensureInventoryHorizonVN(
    trx: Knex,
    opts: EnsureHorizonOptions = {}
): Promise<EnsureHorizonResult> {
    const numberOfDays = Number.isFinite(opts.numberOfDays as number) ? Number(opts.numberOfDays) : 365

    const startYmd = vnTodayYmd()
    const endYmd = addDaysYmd(startYmd, Math.max(0, numberOfDays))

    // 1) lấy danh sách listingId cần chạy
    let listingIds: number[] = []
    if (opts.listingId && Number.isFinite(opts.listingId) && opts.listingId > 0) {
        listingIds = [opts.listingId]
    } else {
        const rows = await trx("listings").select("id").orderBy("id", "asc")
        listingIds = rows.map((r: any) => Number(r.id)).filter((x) => Number.isFinite(x) && x > 0)
    }

    if (listingIds.length === 0) {
        return { horizonTo: endYmd, listingsProcessed: 0, rowsInserted: 0 }
    }

    // 2) lấy max(inventory_date) của inventory theo listing trong 1 query
    const maxRows = await trx("inventory_nights as id")
        .select("id.listing_id")
        .max<{ listing_id: number; maxDate: string | Date | null }[]>({ maxDate: "id.inventory_date" })
        .whereIn("id.listing_id", listingIds)
        .groupBy("id.listing_id")

    const maxMap = new Map<number, string>()
    for (const r of maxRows as any[]) {
        const lid = Number(r.listing_id)
        const md = r.maxDate ? String(r.maxDate).slice(0, 10) : ""
        if (Number.isFinite(lid) && lid > 0 && md) maxMap.set(lid, md)
    }

    // 3) build rows cần insert
    const toInsert: Array<{
        listing_id: number
        inventory_date: string
        status: string
        ref_type: string
        ref_id: null
    }> = []

    for (const lid of listingIds) {
        const maxDate = maxMap.get(lid) || null
        let fromYmd = startYmd

        if (maxDate) {
            if (maxDate >= endYmd) continue
            fromYmd = addDaysYmd(maxDate, 1)
        }

        let cur = fromYmd
        while (cur <= endYmd) {
            toInsert.push({
                listing_id: lid,
                inventory_date: cur,
                status: "AVAILABLE",
                ref_type: "NONE",
                ref_id: null,
            })
            cur = addDaysYmd(cur, 1)
        }
    }

    if (toInsert.length === 0) {
        return { horizonTo: endYmd, listingsProcessed: listingIds.length, rowsInserted: 0 }
    }

    // 4) insert bỏ qua dòng trùng (dựa UNIQUE(listing_id, inventory_date)) => chạy nhiều lần vẫn an toàn
    const insertedRows = await trx("inventory_nights")
        .insert(toInsert)
        .onConflict(["listing_id", "inventory_date"])
        .ignore()
        .returning("id")

    const inserted = Array.isArray(insertedRows) ? insertedRows.length : 0

    return {
        horizonTo: endYmd,
        listingsProcessed: listingIds.length,
        rowsInserted: Number.isFinite(inserted) ? inserted : 0,
    }
}

export type InsertDailyHorizonResult = {
    dayInserted: string
    listingsProcessed: number
    rowsInserted: number
}

/**
 * Mỗi ngày thêm 1 record cho mỗi listing
 * dayToInsert = todayVN + numberOfDays
 */
export async function insertDailyInventoryTailVN(
    trx: Knex,
    numberOfDays = 365
): Promise<InsertDailyHorizonResult> {
    const days = Number.isFinite(numberOfDays as any) && Number(numberOfDays) > 0 ? Number(numberOfDays) : 365

    const today = vnTodayYmd()
    const dayToInsert = addDaysYmd(today, days)

    // đếm listing
    const countRow = await trx("listings").count<{ c: any }>("id as c").first()
    const listingsProcessed = Number((countRow as any)?.c ?? 0) || 0

    // insert 1 ngày cho tất cả listing, tránh loop
    const insertQuery = trx("inventory_nights")
        .insert(
            trx("listings").select(
                "id as listing_id",
                trx.raw("? as inventory_date", [dayToInsert]),
                trx.raw("'AVAILABLE' as status"),
                trx.raw("'NONE' as ref_type"),
                trx.raw("NULL as ref_id")
            )
        )
        .onConflict(["listing_id", "inventory_date"])
        .ignore()
        .returning("id")

    const insertedRows = await insertQuery
    const inserted = Array.isArray(insertedRows) ? insertedRows.length : 0

    return {
        dayInserted: dayToInsert,
        listingsProcessed,
        rowsInserted: Number.isFinite(inserted) ? inserted : 0,
    }
}