import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../config/db';
import { requireAuth } from '../../lib/auth';
import { AppError, parse } from '../../lib/errors';
import { rateLimit } from '../../lib/rate-limit';
import { createWidgetSession, currentCursor, historySchema, messageSchema, publicConversation, sendMessage, serializeConversation, snapshot, type ConversationRow } from './conversations.service';
import { addNote, changeWorkflow, closeWidgetConversation, listNotes, requestHandoff, type WorkflowAction } from './workflow.service';
import type { InboxView } from './contracts';
import { requireWidget } from './widget-auth';
import { streamEvents } from './events';
import { touchTrial } from '../chatbot-settings/runtime';
import { listStatusHistory } from './status-history.service';
import { syncStaffBookings } from './booking-sync';
async function authorizeConversation(id:string){const row=await db('conversations').where({id}).whereNull('trial_id').select('id').first();if(!row)throw new AppError(404,'Không tìm thấy hội thoại');}
const internalHistorySchema = z.object({
  before: z.string().regex(/^\d{1,19}$/).pipe(z.string().refine(v => BigInt(v) > 0n && BigInt(v) <= 9223372036854775807n)).optional(),
});


export const conversationRoutes = Router();
conversationRoutes.use(requireAuth);
conversationRoutes.use((req,_res,next)=>{
  if(req.query['trial']!==undefined)throw new AppError(400,'Phiên chạy thử chỉ dùng để kiểm tra chatbot');
  next();
});
conversationRoutes.get('/events', (req,res)=>streamEvents(req,res));
conversationRoutes.get('/', async (req, res) => {
  const { q, page, before, view } = parse(z.object({
    q: z.string().trim().max(100).default(''),
    view: z.enum(['all', 'waiting', 'accepted', 'mine', 'bot', 'closed']).default('all'),
    page: z.coerce.number().int().positive().max(10000).default(1),
    before: z.string().min(1).max(512).regex(/^[A-Za-z0-9_-]+$/).optional(),
  }).refine(value => !value.before || value.page === 1, { message: 'Không dùng page cùng mốc tải thêm', path: ['page'] }), req.query);
  let boundary: { at: string; id: string } | undefined;
  if (before) {
    try {
      boundary = z.object({ at: z.iso.datetime({ precision: 6 }), id: z.uuid() }).strict().parse(JSON.parse(Buffer.from(before, 'base64url').toString('utf8')));
    } catch { throw new AppError(400, 'Mốc tải hội thoại không hợp lệ'); }
  }
  const cursor = await currentCursor();
  const base = db('conversations as c').join('chat_visitors as v', 'v.id', 'c.visitor_id')
    .where(builder => builder.where('c.last_sequence', '>', 0).orWhere('c.mode', 'WAITING_HUMAN').orWhereNotNull('c.assigned_user_id').orWhere('c.status', 'CLOSED')).whereNotNull('c.last_message_at');
  base.whereNull('c.trial_id');
  if (q) {
    const pattern = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    base.andWhere(builder => builder.whereILike('v.display_name', pattern).orWhereILike('c.last_preview', pattern).orWhereRaw('c.id::text ILIKE ?', [pattern]));
  }
  const filtered = (view: InboxView) => {
    const query = base.clone();
    if (view === 'closed') return query.where('c.status', 'CLOSED');
    if (view === 'waiting') return query.where({ 'c.status': 'OPEN', 'c.mode': 'WAITING_HUMAN' });
    if (view === 'accepted') return query.where({ 'c.status': 'OPEN', 'c.mode': 'HUMAN' });
    if (view === 'bot') return query.where({ 'c.status': 'OPEN', 'c.mode': 'BOT' });
    if (view === 'mine') return query.where({ 'c.status': 'OPEN', 'c.assigned_user_id': req.user!.id });
    return query;
  };
  const counts = {} as Record<InboxView, number>;
  await Promise.all((['all', 'waiting', 'accepted', 'mine', 'bot', 'closed'] as InboxView[]).map(async name => {
    const row = await filtered(name).count('* as total').first(); counts[name] = Number(row?.total || 0);
  }));
  const query = filtered(view);
  if (boundary) {
    const { at, id } = boundary;
    query.andWhere(builder => builder.where('c.last_message_at', '<', at).orWhere(tie => tie.where('c.last_message_at', at).andWhere('c.id', '>', id)));
  }
  // Preserve PostgreSQL microseconds in the continuation token, including tied timestamps.
  const rows = await query.select('c.*','v.display_name',db.raw(`to_char(c.last_message_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as pagination_at`))
    .orderBy('c.last_message_at','desc').orderBy('c.id').limit(31).offset(before ? 0 : (page - 1) * 30) as (ConversationRow & { pagination_at: string })[];
  const visible = rows.slice(0,30), last = visible.at(-1);
  const nextCursor = rows.length > 30 && last ? Buffer.from(JSON.stringify({ at: last.pagination_at, id: last.id })).toString('base64url') : null;
  res.json({ conversations: visible.map(serializeConversation), total: counts[view], counts, page, pageSize: 30, cursor, nextCursor });
});
conversationRoutes.get('/:id/messages', async (req, res) => {
  const id = parse(z.uuid(), req.params['id']);await authorizeConversation(id);
  const { before } = parse(historySchema, req.query);
  res.json(await snapshot(id, before));
});
conversationRoutes.post('/:id/messages', rateLimit('staff-chat-send', 120, 1), async (req, res) => {
  const id = parse(z.uuid(), req.params['id']);await authorizeConversation(id);
  const input = parse(messageSchema, req.body);
  const result = await sendMessage(id, { kind: 'staff', userId: req.user!.id, sessionId: req.sessionId! }, input);
  res.status(result.replayed ? 200 : 201).json(result);
});
for (const action of ['claim', 'release', 'return-to-bot', 'close'] as WorkflowAction[]) {
  conversationRoutes.post(`/:id/${action}`, rateLimit('conversation-workflow', 120, 1), async (req, res) => {
    const id = parse(z.uuid(), req.params['id']);await authorizeConversation(id);
    const { expectedVersion, force } = parse(z.object({ expectedVersion: z.number().int().nonnegative(), force: z.boolean().default(false) }), req.body);
    res.json({ conversation: await changeWorkflow(id, req.user!.id, req.sessionId!, action, expectedVersion, force) });
  });
}
conversationRoutes.get('/:id/notes', async (req, res) => {
  const id = parse(z.uuid(), req.params['id']);await authorizeConversation(id);
  const { before } = parse(internalHistorySchema, req.query);
  res.json(await listNotes(id, before));
});
conversationRoutes.post('/:id/booking-sync',rateLimit('booking-sync',20,1),async(req,res)=>{
  const id=parse(z.uuid(),req.params['id']);await authorizeConversation(id);
  const input=parse(z.object({reservationId:z.string().regex(/^[A-Za-z0-9_-]{1,128}$/).optional()}).strict(),req.body);
  res.json(await syncStaffBookings(id,req.user!.id,req.sessionId!,input.reservationId));
});
conversationRoutes.get('/:id/status-history', async (req, res) => {
  const id = parse(z.uuid(), req.params['id']);await authorizeConversation(id);
  const { before } = parse(internalHistorySchema, req.query);
  res.json(await listStatusHistory(id, before));
});
conversationRoutes.post('/:id/notes', rateLimit('internal-note', 120, 1), async (req, res) => {
  const id = parse(z.uuid(), req.params['id']);await authorizeConversation(id);
  const { clientNoteId, body } = parse(z.object({ clientNoteId: z.uuid(), body: messageSchema.shape.body }), req.body);
  const result = await addNote(id, req.user!.id, req.sessionId!, clientNoteId, body);
  res.status(result.replayed ? 200 : 201).json(result);
});

export const widgetRoutes = Router();
widgetRoutes.post('/sessions', rateLimit('widget-session-create', 60, 60), async (req, res) => res.status(201).json(await createWidgetSession(req.chatbotTrialId)));
widgetRoutes.use(requireWidget);
widgetRoutes.get('/conversation', async (req, res) => {
  if(req.chatbotTrialId)await touchTrial(req.chatbotTrialId);
  const { before } = parse(historySchema, req.query);
  const result = await snapshot(req.widget!.conversationId, before);
  res.json({ ...result, conversation: publicConversation(result.conversation) });
});
widgetRoutes.get('/events', (req, res) => streamEvents(req, res, req.widget!.conversationId));
widgetRoutes.post('/messages', rateLimit('widget-chat-send', 120, 1), async (req, res) => {
  const input = parse(messageSchema, req.body);
  const result = await sendMessage(req.widget!.conversationId, { kind: 'visitor', visitorId: req.widget!.visitorId }, input);
  res.status(result.replayed ? 200 : 201).json({ ...result, conversation: publicConversation(result.conversation) });
});
widgetRoutes.post('/handoff', rateLimit('widget-handoff', 20, 1), async (req, res) => {
  const conversation = await requestHandoff(req.widget!.conversationId, req.widget!.visitorId);
  res.json({ conversation: publicConversation(conversation) });
});
widgetRoutes.post('/close', rateLimit('widget-close', 20, 1), async (req, res) => {
  const conversation = await closeWidgetConversation(req.widget!.conversationId, req.widget!.visitorId);
  res.json({ conversation: publicConversation(conversation) });
});
