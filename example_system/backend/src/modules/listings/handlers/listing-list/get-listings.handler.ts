import type { Response } from "express"
import { db } from "../../../../config/db"
import { AuthedRequest } from "../../../../lib/auth"

type ListingRole = "MANAGEMENT" | "AGENT"

type ListingBase = {
    id: number
    name: string | null
    address: string | null
    capacity: number | null
    created_at?: string
}

type ListingRow = ListingBase & {
    role?: "MANAGER" | "AGENT"
}

type ListingDTO = ListingBase & {
    roles: ListingRole[]
}

function toListingBase(row: {
    id: number
    name: string | null
    address: string | null
    capacity: number | null
    created_at?: string
}): ListingBase {
    return {
        id: row.id,
        name: row.name,
        address: row.address,
        capacity: row.capacity,
        ...(row.created_at ? { created_at: row.created_at } : {}),
    }
}

export async function getListingsHandler(req: AuthedRequest, res: Response) {
    const userCode = req.user?.code as string | undefined

    if (!userCode) {
        return res.status(401).json({ message: "Không được phép truy cập" })
    }

    const hostListings = await db("listings as l")
        .select(
            "l.id",
            "l.name",
            "l.address",
            "l.capacity",
            "l.created_at"
        )
        .where("l.host_user_code", userCode) as ListingRow[]

    const memberRows = await db("listing_members as lm")
        .join("listings as l", "l.id", "lm.listing_id")
        .select(
            "l.id",
            "l.name",
            "l.address",
            "l.capacity",
            "l.created_at",
            "lm.role"
        )
        .where("lm.user_code", userCode)
        .andWhere("lm.status", "ACTIVE") as ListingRow[]

    const map = new Map<number, ListingDTO>()

    for (const row of hostListings) {
        const base = toListingBase(row)

        map.set(base.id, {
            ...base,
            roles: ["MANAGEMENT"],
        })
    }

    for (const row of memberRows) {
        let item = map.get(row.id)

        if (!item) {
            item = {
                ...toListingBase(row),
                roles: [],
            }
            map.set(item.id, item)
        }

        if (row.role === "MANAGER" && !item.roles.includes("MANAGEMENT")) {
            item.roles.push("MANAGEMENT")
        }

        if (row.role === "AGENT" && !item.roles.includes("AGENT")) {
            item.roles.push("AGENT")
        }
    }

    const listings = Array.from(map.values()).sort((a, b) => b.id - a.id)

    return res.json({ listings })
}