import { Router } from 'express';
import bcrypt from 'bcrypt';
import { randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { db } from '../../config/db';
import { env } from '../../config/env';
import { accessToken, cookieName, cookieOptions, createSession, hashToken, publicUser, requireAuth, type UserRow } from '../../lib/auth';
import { AppError, parse } from '../../lib/errors';
import { hashPassword, verifyPassword } from '../../lib/password';
import { contactSchema, fullNameSchema, normalizePhone, passwordSchema, profileSchema, userCodeSchema, verificationCodeSchema } from '../../lib/validation';
import { rateLimit } from '../../lib/rate-limit';
import { audit } from '../../lib/audit';
import { startVerification, verifiedChallenge, verifyChannel } from './verification.service';

export const authRoutes = Router();
const verificationSchema = z.object({ verificationId: z.uuid(), channel: z.enum(['EMAIL','PHONE']), code: verificationCodeSchema });
const challengeIdSchema = z.object({ verificationId: z.uuid() });
const loginSchema = z.object({ identifier: z.string().trim().min(1).max(255), password: passwordSchema });
const dummyHash = bcrypt.hashSync(randomBytes(32).toString('hex'), 12);

function signupEnabled() {
  if (!env.allowSignup) throw new AppError(403, 'Vui lòng liên hệ quản trị viên để cấp tài khoản');
}

authRoutes.get('/config', (_req, res) => res.json({ devOtp: env.devOtp, allowSignup: env.allowSignup, userCodeLength: 4 }));

authRoutes.post('/login', rateLimit('login', 30, 15), async (req, res) => {
  const { identifier, password } = parse(loginSchema, req.body);
  let user: UserRow | undefined;
  if (/^\d{4}$/.test(identifier)) user = await db<UserRow>('users').where({ code: identifier }).first();
  else if (identifier.includes('@')) user = await db<UserRow>('users').where({ email: identifier.toLowerCase() }).first();
  else {
    try { user = await db<UserRow>('users').where({ phone: normalizePhone(identifier) }).first(); }
    catch { /* Return the same credentials error below. */ }
  }
  const correct = await verifyPassword(password, user?.password_hash || dummyHash);
  if (!user || !correct || user.status !== 'ACTIVE') {
    throw new AppError(401, 'Thông tin đăng nhập không đúng hoặc tài khoản đã bị khóa', { identifier: 'Tài khoản hoặc mật khẩu không hợp lệ' });
  }
  const userId = user.id;
  const result = await db.transaction(async trx => {
    const current = await trx<UserRow>('users').where({ id: userId }).forUpdate().first();
    if (!current || current.status !== 'ACTIVE' || current.password_hash !== user!.password_hash) throw new AppError(401, 'Thông tin tài khoản đã thay đổi, vui lòng đăng nhập lại');
    const session = await createSession(current, req, res, trx);
    await audit(current.id, 'AUTH_LOGIN', current.id, {}, trx);
    return session;
  });
  res.json(result);
});

authRoutes.post('/refresh', async (req, res) => {
  const token = req.cookies?.[cookieName];
  if (typeof token !== 'string' || !/^[a-f0-9]{96}$/.test(token)) throw new AppError(401, 'Phiên đăng nhập đã hết hạn');
  const hash = hashToken(token);
  const candidate = await db('auth_sessions').where({ refresh_token_hash: hash }).first();
  if (!candidate) { res.clearCookie(cookieName, cookieOptions); throw new AppError(401, 'Phiên đăng nhập không hợp lệ'); }
  const result = await db.transaction(async trx => {
    // Lock users before sessions consistently with password changes/account locking.
    const user = await trx<UserRow>('users').where({ id: candidate.user_id }).forUpdate().first();
    const session = await trx('auth_sessions').where({ id: candidate.id, refresh_token_hash: hash }).forUpdate().first();
    if (!user || user.status !== 'ACTIVE' || !session || session.revoked_at || new Date(session.expires_at) <= new Date()) {
      throw new AppError(401, 'Phiên đã bị thu hồi hoặc tài khoản đã bị khóa');
    }
    const next = randomBytes(48).toString('hex');
    const expires = new Date(Date.now() + env.refreshDays * 86400000);
    await trx('auth_sessions').where({ id: session.id }).update({ refresh_token_hash: hashToken(next), last_used_at: new Date(), expires_at: expires });
    res.cookie(cookieName, next, { ...cookieOptions, expires });
    return { accessToken: accessToken(user, session.id), user: publicUser(user) };
  });
  res.json(result);
});

authRoutes.post('/logout', async (req, res) => {
  const token = req.cookies?.[cookieName];
  if (typeof token === 'string') {
    await db.transaction(async trx => {
      const rows = await trx('auth_sessions').where({ refresh_token_hash: hashToken(token) }).whereNull('revoked_at')
        .update({ revoked_at: new Date() }).returning(['user_id', 'id']);
      if (rows[0]) await audit(rows[0].user_id, 'AUTH_LOGOUT', rows[0].id, {}, trx);
    });
  }
  res.clearCookie(cookieName, cookieOptions);
  res.json({ message: 'Đã đăng xuất.' });
});

authRoutes.get('/sessions', requireAuth, async (req, res) => {
  const rows = await db('auth_sessions').where({ user_id: req.user!.id }).whereNull('revoked_at')
    .where('expires_at', '>', new Date()).orderBy('created_at', 'desc');
  res.json({ sessions: rows.map(row => ({ id: row.id, deviceName: row.device_name, ip: row.ip,
    createdAt: row.created_at, lastUsedAt: row.last_used_at, expiresAt: row.expires_at, isCurrent: row.id === req.sessionId })) });
});
authRoutes.delete('/sessions/others', requireAuth, async (req, res) => {
  const count = await db.transaction(async trx => {
    const total = await trx('auth_sessions').where({ user_id: req.user!.id }).whereNot({ id: req.sessionId })
      .whereNull('revoked_at').update({ revoked_at: new Date() });
    await audit(req.user!.id, 'SESSIONS_REVOKED', req.user!.id, { count: total }, trx);
    return total;
  });
  res.json({ message: 'Đã đăng xuất các thiết bị khác.', count });
});
authRoutes.delete('/sessions/:id', requireAuth, async (req, res) => {
  const id = parse(z.uuid(), req.params.id);
  const count = await db('auth_sessions').where({ id, user_id: req.user!.id }).whereNull('revoked_at').update({ revoked_at: new Date() });
  if (!count) throw new AppError(404, 'Không tìm thấy phiên đăng nhập');
  if (id === req.sessionId) res.clearCookie(cookieName, cookieOptions);
  await audit(req.user!.id, 'SESSION_REVOKED', id);
  res.json({ message: 'Đã đăng xuất thiết bị.', isCurrent: id === req.sessionId });
});

authRoutes.put('/password', requireAuth, rateLimit('change-password', 10, 15), async (req, res) => {
  const data = parse(z.object({ currentPassword: passwordSchema, newPassword: passwordSchema, logoutOtherDevices: z.boolean().default(false) }), req.body);
  const passwordHash = await hashPassword(data.newPassword);
  await db.transaction(async trx => {
    const user = await trx<UserRow>('users').where({ id: req.user!.id }).forUpdate().first();
    if (!user || !(await verifyPassword(data.currentPassword, user.password_hash))) throw new AppError(400, 'Mật khẩu hiện tại không đúng', { currentPassword: 'Mật khẩu hiện tại không đúng' });
    await trx('users').where({ id: user.id }).update({ password_hash: passwordHash, updated_at: new Date() });
    if (data.logoutOtherDevices) await trx('auth_sessions').where({ user_id: user.id }).whereNot({ id: req.sessionId }).whereNull('revoked_at').update({ revoked_at: new Date() });
    await audit(user.id, 'PASSWORD_CHANGED', user.id, { logoutOtherDevices: data.logoutOtherDevices }, trx);
  });
  res.json({ message: data.logoutOtherDevices ? 'Đã đổi mật khẩu và đăng xuất các thiết bị khác.' : 'Đã đổi mật khẩu.' });
});

authRoutes.post('/register/start', rateLimit('register-start', 10, 60), async (req, res) => {
  signupEnabled();
  const { code, email, phone } = parse(contactSchema.extend({ code: userCodeSchema }), req.body);
  if (await db('users').where({ code }).first()) {
    throw new AppError(409, 'Mã người dùng đã được sử dụng', { code: 'Mã người dùng đã được sử dụng, vui lòng chọn mã khác' });
  }
  const exists = await db('users').where({ email }).orWhere({ phone }).first();
  if (exists) throw new AppError(409, 'Email hoặc số điện thoại đã được sử dụng');
  res.json(await startVerification('REGISTER', email, phone));
});
authRoutes.post('/register/verify', rateLimit('register-verify', 40, 15), async (req, res) => {
  signupEnabled();
  const data = parse(verificationSchema, req.body);
  res.json(await verifyChannel(data.verificationId, 'REGISTER', data.channel, data.code));
});
authRoutes.post('/register', rateLimit('register-complete', 10, 60), async (req, res) => {
  signupEnabled();
  const data = parse(profileSchema.extend({ code: userCodeSchema, verificationId: z.uuid(), password: passwordSchema }), req.body);
  const passwordHash = await hashPassword(data.password);
  const user = await db.transaction(async trx => {
    const challenge = await verifiedChallenge(trx, data.verificationId, 'REGISTER');
    const rows = await trx<UserRow>('users').insert({ code: data.code, email: challenge.email, phone: challenge.phone,
      full_name: data.fullName, dob: data.dob || null, gender: data.gender || null,
      role: 'AGENT', status: 'ACTIVE', password_hash: passwordHash }).returning('*');
    const created = rows[0]!;
    await trx('account_verifications').where({ id: challenge.id }).update({ used_at: new Date() });
    await audit(created.id, 'ACCOUNT_REGISTERED', created.id, {}, trx);
    return created;
  });
  res.status(201).json({ message: 'Tạo tài khoản thành công.', user: publicUser(user) });
});

authRoutes.post('/forgot/start', rateLimit('forgot-start', 10, 60), async (req, res) => {
  const data = parse(contactSchema.extend({ fullName: fullNameSchema }), req.body);
  const user = await db<UserRow>('users').where({ email: data.email, phone: data.phone, status: 'ACTIVE' }).first();
  const matches = user?.full_name.normalize('NFC').toLocaleLowerCase('vi') === data.fullName.normalize('NFC').toLocaleLowerCase('vi');
  const result = user && matches ? await startVerification('RESET', data.email, data.phone, user.id)
    : { verificationId: randomUUID(), expiresAt: new Date(Date.now() + 600000) };
  res.json({ ...result, message: 'Nếu thông tin khớp tài khoản, mã xác minh sẽ được cấp.' });
});
authRoutes.post('/forgot/verify', rateLimit('forgot-verify', 40, 15), async (req, res) => {
  const data = parse(verificationSchema, req.body);
  res.json(await verifyChannel(data.verificationId, 'RESET', data.channel, data.code));
});
authRoutes.post('/forgot/reset', rateLimit('forgot-reset', 10, 60), async (req, res) => {
  const data = parse(challengeIdSchema.extend({ newPassword: passwordSchema }), req.body);
  const hash = await hashPassword(data.newPassword);
  await db.transaction(async trx => {
    // Read the owner first; locking order is users -> challenge -> sessions.
    const candidate = await trx('account_verifications').where({ id: data.verificationId, purpose: 'RESET' }).first();
    if (!candidate?.user_id) throw new AppError(400, 'Phiên xác minh không hợp lệ');
    const user = await trx<UserRow>('users').where({ id: candidate.user_id }).forUpdate().first();
    if (!user || user.status !== 'ACTIVE') throw new AppError(400, 'Không thể đặt lại mật khẩu cho tài khoản này');
    const challenge = await verifiedChallenge(trx, data.verificationId, 'RESET', user.id);
    await trx('users').where({ id: user.id }).update({ password_hash: hash, updated_at: new Date() });
    await trx('auth_sessions').where({ user_id: user.id }).whereNull('revoked_at').update({ revoked_at: new Date() });
    await trx('account_verifications').where({ user_id: user.id, purpose: 'RESET' }).whereNull('used_at').update({ used_at: new Date() });
    await audit(user.id, 'PASSWORD_RESET', challenge.user_id, {}, trx);
  });
  res.clearCookie(cookieName, cookieOptions);
  res.json({ message: 'Đã đặt lại mật khẩu. Vui lòng đăng nhập lại trên các thiết bị.' });
});
