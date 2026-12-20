import type { Request, Response, NextFunction } from "express"
import { verifyJwt } from "./jwt"

export type AuthedUser = {
  id: number
  code: string
  fullName?: string
  role: "ADMIN" | "USER"
  sessionId?: number | null
}

export type AuthedRequest = Request & { user?: AuthedUser }

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  try {
    const auth = req.headers.authorization || ""
    const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : ""

    if (!token) {
      return res.status(401).json({ message: "Thiếu access token" })
    }

    const payload = verifyJwt<{
      sub: string
      email?: string
      code: string
      fullName?: string
      role: "ADMIN" | "USER"
      sessionId?: number | string | null
    }>(token)

    const userId = Number(payload.sub)
    const code = String((payload as any).code || "").trim()
    const fullName = String((payload as any).fullName || (payload as any).full_name || "").trim()
    const role = String((payload as any).role || "").trim().toUpperCase()
    const sessionIdRaw = (payload as any).sessionId
    const sessionId = sessionIdRaw === undefined || sessionIdRaw === null
      ? null
      : Number(sessionIdRaw)

    if (!Number.isFinite(userId) || userId <= 0 || !code || !role) {
      return res.status(401).json({ message: "Token thiếu thông tin code/role" })
    }

    if (role !== "ADMIN" && role !== "USER") {
      return res.status(401).json({ message: "Role trong token không hợp lệ" })
    }

    if (sessionId !== null && (!Number.isFinite(sessionId) || sessionId <= 0)) {
      return res.status(401).json({ message: "Token thiếu thông tin phiên đăng nhập" })
    }

    req.user = {
      id: userId,
      code,
      role: role as "ADMIN" | "USER",
      sessionId,
      ...(fullName ? { fullName } : {}),
    }

    return next()
  } catch (e: any) {
    return res.status(401).json({ message: "Access token không hợp lệ" })
  }
}