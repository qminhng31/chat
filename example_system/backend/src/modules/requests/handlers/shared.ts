import { db } from "../../../config/db"

export type Me = { code: string; role: string }

type DbOrTrx = typeof db

export function zodErrorsToFieldErrors(issues: any[]) {
    const out: Record<string, string> = {}

    for (const it of issues) {
        const key = it.path?.[0] ? String(it.path[0]) : "message"
        if (!out[key]) out[key] = it.message
    }

    return out
}

export const optionalNonNegativeNumber = (z: any) =>
    z.preprocess(
        (v: unknown) => {
            if (v === "" || v === null || v === undefined) return undefined
            return v
        },
        z.coerce.number().nonnegative().optional()
    )

export async function isAgentOfListing(
    dbOrTrx: DbOrTrx,
    listingId: number,
    userCode: string
): Promise<boolean> {
    const row = await dbOrTrx("listing_members")
        .select("listing_id")
        .where({
            listing_id: listingId,
            user_code: userCode,
            role: "AGENT",
            status: "ACTIVE",
        })
        .first()

    return !!row
}

export async function validateListingAndAgent(
    dbOrTrx: DbOrTrx,
    listingId: number,
    userCode: string
): Promise<{ ok: true } | { ok: false; status: number; message: string }> {
    const listing = await dbOrTrx("listings")
        .select("id")
        .where({ id: listingId })
        .first()

    if (!listing) {
        return {
            ok: false,
            status: 404,
            message: "Không tìm thấy nhà",
        }
    }

    const ok = await isAgentOfListing(dbOrTrx, listingId, userCode)
    if (!ok) {
        return {
            ok: false,
            status: 403,
            message: "Bạn không có quyền gửi yêu cầu cho nhà này",
        }
    }

    return { ok: true }
}