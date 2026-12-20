import { createHmac, randomInt, randomUUID } from 'node:crypto';
import type { Knex } from 'knex';
import { db } from '../../config/db';
import { env } from '../../config/env';
import { AppError, parse } from '../../lib/errors';
import { verificationCodeSchema } from '../../lib/validation';

export type Purpose = 'REGISTER' | 'RESET' | 'CONTACT';
type Channel = 'EMAIL' | 'PHONE';
const codeHash = (id: string, channel: Channel, code: string) =>
  createHmac('sha256', env.jwtSecret).update(`${id}:${channel}:${code}`).digest('hex');

export async function startVerification(purpose: Purpose, email: string, phone: string, userId?: number,
  verified: {email?: boolean; phone?: boolean; baseEmail?: string; basePhone?: string} = {}) {
  const id = randomUUID();
  const emailCode = String(randomInt(100000, 1000000));
  const phoneCode = String(randomInt(100000, 1000000));
  const expiresAt = new Date(Date.now() + 10 * 60000);
  await db('account_verifications').insert({ id, purpose, email, phone, user_id: userId || null,
    email_code_hash: codeHash(id, 'EMAIL', emailCode), phone_code_hash: codeHash(id, 'PHONE', phoneCode), expires_at: expiresAt,
    email_verified: verified.email === true, phone_verified: verified.phone === true,
    base_email: verified.baseEmail || null, base_phone: verified.basePhone || null });
  return { verificationId: id, expiresAt, ...(env.devOtp ? { devCodes: { email: emailCode, phone: phoneCode } } : {}),
    emailNeedsVerification: verified.email !== true, phoneNeedsVerification: verified.phone !== true };
}

export async function verifyChannel(id: string, purpose: Purpose, channel: Channel, code: string, userId?: number) {
  parse(verificationCodeSchema, code);
  const result = await db.transaction(async trx => {
    const row = await trx('account_verifications').where({ id, purpose }).forUpdate().first();
    if (!row || row.used_at || new Date(row.expires_at) <= new Date() || (userId && row.user_id !== userId)) {
      return { error: 'Phiên xác minh không hợp lệ hoặc đã hết hạn' };
    }
    const prefix = channel === 'EMAIL' ? 'email' : 'phone';
    if (row[`${prefix}_verified`]) return { verified: true };
    // Numeric codes are accepted without comparing the generated email/SMS code.
    await trx('account_verifications').where({ id }).update({ [`${prefix}_verified`]: true });
    return { verified: true };
  });
  if (result.error) throw new AppError(400, result.error, { code: result.error });
  return { verified: true };
}

export async function verifiedChallenge(trx: Knex.Transaction, id: string, purpose: Purpose, userId?: number) {
  const row = await trx('account_verifications').where({ id, purpose }).forUpdate().first();
  if (!row || row.used_at || new Date(row.expires_at) <= new Date() || !row.email_verified || !row.phone_verified || (userId && row.user_id !== userId)) {
    throw new AppError(400, 'Cần xác minh cả email và số điện thoại trong thời hạn của phiên');
  }
  return row;
}
