import type { Request, Response } from 'express';
import { z } from 'zod';
import { db } from '../../config/db';
import { AppError, parse } from '../../lib/errors';
import { chatChanges, currentCursor, publicConversation } from './conversations.service';

const openStreams = new Set<Response>();
const counts = new Map<string, number>();
export function closeChatStreams() { for (const stream of openStreams) stream.end(); }
export async function streamEvents(req: Request, res: Response, conversationId?: string) {
  const raw = req.get('last-event-id') || req.query['cursor'] || '0';
  let cursor = parse(z.string().regex(/^\d{1,19}$/).refine(v => BigInt(v) <= 9223372036854775807n), raw);
  if (BigInt(cursor) > BigInt(await currentCursor())) throw new AppError(400, 'Mốc cập nhật không hợp lệ, vui lòng tải lại hội thoại');
  const principal = req.widget ? `visitor:${req.widget.visitorId}` : `staff:${req.user!.id}`;
  if ((counts.get(principal) || 0) >= 8 || openStreams.size >= 200) throw new AppError(429, 'Đã mở quá nhiều kết nối chat, vui lòng đóng bớt tab');
  counts.set(principal, (counts.get(principal) || 0) + 1);
  openStreams.add(res);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  res.write('retry: 1500\nevent: ready\ndata: {}\n\n');
  let busy = false, queued = false, stopped = false;
  const valid = async () => {
    if(req.chatbotTrialId && !(await db('chatbot_trials').where({id:req.chatbotTrialId,status:'ACTIVE'}).where('expires_at','>',new Date()).first())){if(!stopped){res.write('event: trial.closed\ndata: {}\n\n');res.end();}return false;}
    if (req.widget) return !!(await db('chat_visitors').where({ id: req.widget.visitorId }).where('expires_at', '>', new Date()).first());
    if (req.accessExpiresAt && req.accessExpiresAt <= Date.now()) return false;
    return !!(await db('auth_sessions as s').join('users as u', 'u.id', 's.user_id')
      .where('s.id', req.sessionId!).where('u.id', req.user!.id).where('u.status', 'ACTIVE')
      .whereNull('s.revoked_at').where('s.expires_at', '>', new Date()).first());
  };
  async function pump() {
    if (stopped) return;
    if (busy) { queued = true; return; }
    busy = true;
    try {
      do {
        queued = false;
        if (!(await valid())) {
          if (!stopped && !res.writableEnded) { res.write('event: auth.required\ndata: {}\n\n'); res.end(); }
          break;
        }
        const query = db('conversation_events').where('id', '>', cursor).orderBy('id').limit(100);
        if (conversationId) query.andWhere('conversation_id', conversationId);
        else query.whereIn('conversation_id',db('conversations').select('id').whereNull('trial_id'));
        const events = await query;
        for (const event of events) {
          if (stopped) break;
          cursor = String(event.id);
          // Staff-only events must never enter a visitor stream, including replay.
          if (conversationId && !['message.created', 'conversation.updated'].includes(event.type)) continue;
          const payload = conversationId ? { ...event.payload, conversation: publicConversation(event.payload.conversation) } : event.payload;
          const accepted = res.write(`id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(payload)}\n\n`);
          if (!accepted) { res.end(); break; }
        }
        if (events.length === 100 && !res.writableEnded) queued = true;
      } while (queued && !stopped && !res.writableEnded);
    } catch {
      if (!stopped) res.end();
    } finally { busy = false; }
  }
  const notify = () => { void pump(); };
  const poll = setInterval(notify, 1500);
  const heartbeat = setInterval(() => { if (!stopped && !res.write(': heartbeat\n\n')) res.end(); }, 15000);
  poll.unref(); heartbeat.unref();
  chatChanges.on('changed', notify);
  res.once('close', () => {
    stopped = true; clearInterval(poll); clearInterval(heartbeat);
    chatChanges.off('changed', notify); openStreams.delete(res);
    const remaining = (counts.get(principal) || 1) - 1;
    if (remaining) counts.set(principal, remaining); else counts.delete(principal);
  });
  await pump();
}
