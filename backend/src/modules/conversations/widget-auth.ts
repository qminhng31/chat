import type { Request, Response, NextFunction } from 'express';
import { db } from '../../config/db';
import { hashToken } from '../../lib/auth';
import { AppError } from '../../lib/errors';
import { activeTrial } from '../chatbot-settings/runtime';

declare global {
  namespace Express { interface Request { widget?: { visitorId: string; conversationId: string; expiresAt: Date;trialId?:string; }; } }
}
export async function requireWidget(req: Request, _res: Response, next: NextFunction) {
  const token = req.headers.authorization?.match(/^Bearer ([a-f0-9]{96})$/)?.[1];
  if (!token) throw new AppError(401, 'Phiên chat không hợp lệ');
  if(req.chatbotTrialId)await activeTrial(db,req.chatbotTrialId);
  const query = db('chat_visitors as v').join('conversations as c', 'c.visitor_id', 'v.id')
    .where('v.token_hash', hashToken(token)).where('v.expires_at', '>', new Date())
    .select('v.id as visitor_id', 'c.id as conversation_id', 'v.expires_at');
  req.chatbotTrialId?query.where('c.trial_id',req.chatbotTrialId):query.whereNull('c.trial_id');
  const row=await query.first();
  if (!row) throw new AppError(401, 'Phiên chat đã hết hạn');
  req.widget = { visitorId: row.visitor_id, conversationId: row.conversation_id, expiresAt: row.expires_at,trialId:req.chatbotTrialId };
  next();
}
