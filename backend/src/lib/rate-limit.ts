import type { RequestHandler } from 'express';
import { db } from '../config/db';
import { hashToken } from './auth';
import { AppError } from './errors';

export function rateLimit(scope: string, maximum: number, minutes: number): RequestHandler {
  return async (req, res, next) => {
    const key = hashToken(`${scope}:${req.ip || 'unknown'}`);
    const end = new Date(Date.now() + minutes * 60000);
    const result = await db.raw(`INSERT INTO auth_rate_limits (key, attempts, window_end) VALUES (?, 1, ?)
      ON CONFLICT (key) DO UPDATE SET
        attempts = CASE WHEN auth_rate_limits.window_end <= now() THEN 1 ELSE auth_rate_limits.attempts + 1 END,
        window_end = CASE WHEN auth_rate_limits.window_end <= now() THEN EXCLUDED.window_end ELSE auth_rate_limits.window_end END
      RETURNING attempts, window_end`, [key, end]);
    const row = result.rows[0];
    if (row.attempts > maximum) {
      res.setHeader('Retry-After', Math.max(1, Math.ceil((new Date(row.window_end).getTime() - Date.now()) / 1000)));
      throw new AppError(429, 'Bạn thao tác quá nhiều lần, vui lòng thử lại sau');
    }
    next();
  };
}
