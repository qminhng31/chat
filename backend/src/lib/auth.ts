import type { Request, Response, NextFunction } from 'express';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { UAParser } from 'ua-parser-js';
import type { Knex } from 'knex';
import { db } from '../config/db';
import { env } from '../config/env';
import { AppError } from './errors';

export interface UserRow {
  id: number; code: string; email: string; phone: string; full_name: string;
  role: 'ADMIN' | 'AGENT'; status: 'ACTIVE' | 'DISABLED';
  dob: string | Date | null; gender: string | null; password_hash: string;
  created_at: Date; updated_at: Date;
  avatar_version?: string | null;
}
declare global {
  namespace Express { interface Request { user?: UserRow; sessionId?: string; accessExpiresAt?: number; } }
}
export const hashToken = (value: string) => createHash('sha256').update(value).digest('hex');
export const cookieName = 'chat_refresh';
export const cookieOptions = { httpOnly: true, secure: env.production, sameSite: 'lax' as const, path: '/api/auth' };

export function publicUser(user: UserRow) {
  // PostgreSQL DATE is a calendar date; converting pg's local Date to UTC shifts it.
  const dob = user.dob instanceof Date
    ? [user.dob.getFullYear(), String(user.dob.getMonth() + 1).padStart(2, '0'), String(user.dob.getDate()).padStart(2, '0')].join('-')
    : user.dob;
  return { id: user.id, code: user.code, fullName: user.full_name, email: user.email,
    phone: user.phone, role: user.role, status: user.status,
    dob, gender: user.gender, createdAt: user.created_at,
    avatarUrl: user.avatar_version ? `/api/users/me/avatar?v=${user.avatar_version}` : null };
}
export function accessToken(user: UserRow, sessionId: string) {
  return jwt.sign({ typ: 'access', sid: sessionId }, env.jwtSecret, {
    subject: String(user.id), issuer: 'chat', audience: 'chat-admin',
    algorithm: 'HS256', expiresIn: env.accessTtl,
  });
}
export async function createSession(user: UserRow, req: Request, res: Response, trx: Knex.Transaction) {
  const token = randomBytes(48).toString('hex');
  const id = randomUUID();
  const ua = req.get('user-agent')?.slice(0,500) || '';
  const parsed = new UAParser(ua).getResult();
  const expires = new Date(Date.now() + env.refreshDays * 86400000);
  await trx('auth_sessions').insert({ id, user_id: user.id, refresh_token_hash: hashToken(token),
    ip: req.ip, user_agent: ua, device_name: `${parsed.os.name || 'Thiết bị'} · ${parsed.browser.name || 'Trình duyệt'}`,
    expires_at: expires });
  res.cookie(cookieName, token, { ...cookieOptions, expires });
  return { accessToken: accessToken(user, id), user: publicUser(user) };
}
export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  let payload: jwt.JwtPayload;
  try {
    const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
    if (!token) throw new Error();
    const decoded = jwt.verify(token, env.jwtSecret, {
      algorithms: ['HS256'], issuer: 'chat', audience: 'chat-admin',
    });
    if (typeof decoded === 'string' || decoded.typ !== 'access' || !decoded.sid || !decoded.sub) throw new Error();
    payload = decoded;
  } catch { throw new AppError(401, 'Phiên đăng nhập không hợp lệ, vui lòng đăng nhập lại'); }
  const row = await db('auth_sessions as s').join('users as u', 'u.id', 's.user_id')
    .where('s.id', payload.sid).where('u.id', Number(payload.sub))
    .whereNull('s.revoked_at').where('s.expires_at', '>', new Date()).where('u.status', 'ACTIVE')
    .select('u.*').first<UserRow>();
  if (!row) throw new AppError(401, 'Phiên đã bị thu hồi hoặc tài khoản đã bị khóa');
  req.user = row; req.sessionId = payload.sid;
  req.accessExpiresAt = Number(payload.exp) * 1000;
  next();
}
export function requireAdmin(req: Request, _res: Response, next: NextFunction) {
  if (req.user?.role !== 'ADMIN') throw new AppError(403, 'Chỉ quản trị viên được thực hiện thao tác này');
  next();
}
