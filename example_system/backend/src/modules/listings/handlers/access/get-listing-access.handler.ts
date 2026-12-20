import type { Response } from "express"
import { db } from "../../../../config/db"
import type { AuthedRequest } from "../../../../lib/auth"

type RequiredRole = "ADMIN" | "HOST" | "MANAGER" | "AGENT"

export async function getListingAccessHandler(req: AuthedRequest, res: Response) {
    const listingId = Number(req.params.listingId || 0)
    const requiredRole = String(req.query.role || "").trim().toUpperCase() as RequiredRole

    if (!Number.isInteger(listingId) || listingId <= 0) {
        return res.status(400).json({
            ok: false,
        })
    }

    if (!["ADMIN", "HOST", "MANAGER", "AGENT"].includes(requiredRole)) {
        return res.status(400).json({
            ok: false,
        })
    }

    const user = req.user
    if (!user) {
        return res.status(401).json({
            ok: false,
        })
    }

    const actorCode = String(user.code || "").trim()
    if (!actorCode) {
        return res.status(401).json({
            ok: false,
        })
    }

    try {
        const listing = await db("listings")
            .select("id", "name", "host_user_code", "status")
            .where({ id: listingId })
            .first()

        if (!listing) {
            return res.status(404).json({
                ok: false,
            })
        }

        if (listing.status && String(listing.status).toUpperCase() !== "ACTIVE") {
            return res.status(403).json({
                ok: false,
                listing: {
                    id: listing.id,
                    name: listing.name,
                    status: listing.status,
                },
            })
        }

        if (requiredRole === "ADMIN") {
            const actorRole = String(user.role || "").toUpperCase()

            if (actorRole !== "ADMIN") {
                return res.status(403).json({
                    ok: false,
                    listing: {
                        id: listing.id,
                        name: listing.name,
                        status: listing.status,
                    },
                })
            }

            return res.json({
                ok: true,
                listing: {
                    id: listing.id,
                    name: listing.name,
                    status: listing.status,
                },
            })
        }

        if (requiredRole === "HOST") {
            const isHost = String(listing.host_user_code || "") === actorCode

            if (!isHost) {
                return res.status(403).json({
                    ok: false,
                    listing: {
                        id: listing.id,
                        name: listing.name,
                        status: listing.status,
                    },
                })
            }

            return res.json({
                ok: true,
                listing: {
                    id: listing.id,
                    name: listing.name,
                    status: listing.status,
                },
            })
        }

        if (requiredRole === "MANAGER") {
            const managerRow = await db("listing_members")
                .select("role")
                .where({
                    listing_id: listingId,
                    user_code: actorCode,
                    role: "MANAGER",
                    status: "ACTIVE",
                })
                .first()

            const isManager = !!managerRow

            if (!isManager) {
                return res.status(403).json({
                    ok: false,
                    listing: {
                        id: listing.id,
                        name: listing.name,
                        status: listing.status,
                    },
                })
            }

            return res.json({
                ok: true,
                listing: {
                    id: listing.id,
                    name: listing.name,
                    status: listing.status,
                },
            })
        }

        if (requiredRole === "AGENT") {
            const agentRow = await db("listing_members")
                .select("role")
                .where({
                    listing_id: listingId,
                    user_code: actorCode,
                    role: "AGENT",
                    status: "ACTIVE",
                })
                .first()

            const isAgent = !!agentRow

            if (!isAgent) {
                return res.status(403).json({
                    ok: false,
                    listing: {
                        id: listing.id,
                        name: listing.name,
                        status: listing.status,
                    },
                })
            }

            return res.json({
                ok: true,
                listing: {
                    id: listing.id,
                    name: listing.name,
                    status: listing.status,
                },
            })
        }
    } catch (error) {
        console.error("[getListingAccessHandler] error:", error)
        return res.status(500).json({
            ok: false,
        })
    }
}