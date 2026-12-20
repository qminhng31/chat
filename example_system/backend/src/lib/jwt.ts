import jwt from "jsonwebtoken"

const issuer = process.env.JWT_ISSUER || "booking-authority"
const audience = process.env.JWT_AUDIENCE || "booking-web"
const secret = process.env.JWT_SECRET || "dev-secret"

export type AccessTokenPayload = {
  sub: string
  email: string
  code: string
  fullName: string
  role: "ADMIN" | "USER"
  sessionId: number
}

export function signAccessToken(payload: AccessTokenPayload, ttlSeconds: number) {
  return jwt.sign(
    {
      email: payload.email,
      code: payload.code,
      fullName: payload.fullName,
      role: payload.role,
      sessionId: payload.sessionId,
    },
    secret,
    {
      algorithm: "HS256",
      subject: payload.sub,
      issuer,
      audience,
      expiresIn: ttlSeconds,
    }
  )
}

export function signRefreshToken(sessionId: string, userId: string, ttlDays: number) {
  return jwt.sign(
    { sid: sessionId },
    secret,
    {
      algorithm: "HS256",
      subject: userId,
      issuer,
      audience,
      expiresIn: `${ttlDays}d`,
    }
  )
}

export function verifyJwt<T extends object>(token: string) {
  const decoded = jwt.verify(token, secret, { issuer, audience }) as jwt.JwtPayload

  const sub = decoded.sub
  if (!sub) throw new Error("Missing sub")

  return decoded as unknown as T & { sub: string; exp: number; iat: number }
}