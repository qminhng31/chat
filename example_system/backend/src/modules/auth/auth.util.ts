import { Knex } from "knex"

export function refreshCookieOptions() {
    const isProd = process.env.NODE_ENV === "production"

    return {
        httpOnly: true,
        secure: isProd,
        sameSite: "lax" as const,
        path: "/api/auth/refresh",
    }
}

export function zodErrorsToFieldErrors(issues: any[]) {
    const errors: Record<string, string> = {}

    for (const issue of issues) {
        const field = issue.path?.[0]
        if (field && !errors[field]) {
            errors[field] = issue.message
        }
    }

    return errors
}

export async function generateUserCode(db: Knex): Promise<string> {
    while (true) {
        const code = Math.floor(10000 + Math.random() * 90000).toString()

        const exists = await db("users")
            .where({ code })
            .first()

        if (!exists) return code
    }
}