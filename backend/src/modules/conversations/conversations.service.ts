import { EventEmitter } from 'node:events';
import { randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Knex } from 'knex';
import { db } from '../../config/db';
import { AppError } from '../../lib/errors';
import { audit } from '../../lib/audit';
import { hashToken, type UserRow } from '../../lib/auth';
import type { ChatMessage, ConversationState, ConversationSummary, MessageCreatedEvent, PublicConversation, StatusHistoryContext } from './contracts';
import { recordStatusChange } from './status-history.service';
import { activeTrial } from '../chatbot-settings/runtime';

export const chatChanges = new EventEmitter();
chatChanges.setMaxListeners(0);
export const messageSchema = z.object({
  clientMessageId: z.uuid(),
  body: z.string().trim().min(1, 'Nhập nội dung tin nhắn').max(4000, 'Tin nhắn tối đa 4.000 ký tự'),
});
export const historySchema = z.object({ before: z.coerce.number().int().positive().max(2147483647).optional() });
export interface ConversationRow {
  id: string; visitor_id: string; status: ConversationSummary['status']; mode: ConversationSummary['mode'];
  last_sequence: number; last_preview: string; last_message_at: Date | null; created_at: Date;
  display_name: string;
  assigned_user_id: number | null; assigned_name: string | null; waiting_since: Date | null;
  trial_id:string|null;requested_outside_hours:boolean;next_shift_at:Date|null;handoff_notice:string|null;
  handoff_reason: string | null; closed_at: Date | null; state_version: number; revision: number; bot_pending: boolean;
}
export interface MessageRow {
  id: string; conversation_id: string; sequence: number; client_message_id: string; sender_key: string;
  sender_type: ChatMessage['senderType']; sender_user_id: number | null; sender_name: string;
  body: string; attachments?: ChatMessage['attachments']; created_at: Date;
}
type Sender = { kind: 'visitor'; visitorId: string } | { kind: 'staff'; userId: number; sessionId: string };
const iso = (value: Date | string) => new Date(value).toISOString();
export const serializeMessage = (row: MessageRow): ChatMessage => ({
  id: row.id, conversationId: row.conversation_id, sequence: row.sequence,
  clientMessageId: row.client_message_id, senderType: row.sender_type,
  senderUserId: row.sender_user_id, senderName: row.sender_type === 'BOT' ? 'AI chatbot' : row.sender_name, body: row.body,
  ...(row.attachments?.length ? {attachments:row.attachments} : {}), createdAt: iso(row.created_at),
});
export const serializeConversation = (row: ConversationRow): ConversationSummary => ({
  id: row.id, visitorName: row.display_name, status: row.status, mode: row.mode,
  lastSequence: row.last_sequence, lastPreview: row.last_preview,
  lastMessageAt: row.last_message_at ? iso(row.last_message_at) : null, createdAt: iso(row.created_at),
  assignedUserId: row.assigned_user_id, assignedName: row.assigned_name,
  waitingSince: row.waiting_since ? iso(row.waiting_since) : null, handoffReason: row.handoff_reason,
  closedAt: row.closed_at ? iso(row.closed_at) : null, stateVersion: row.state_version,
  revision: row.revision, botPending: row.bot_pending,
  trialId:row.trial_id||null,requestedOutsideHours:row.requested_outside_hours||false,nextShiftAt:row.next_shift_at?iso(row.next_shift_at):null,handoffNotice:row.handoff_notice||null,
});
export function publicConversation(c: ConversationSummary): PublicConversation {
  const { assignedUserId, stateVersion, handoffReason, ...visible } = c;
  return visible;
}
export async function publishEvent(trx: Knex.Transaction, conversationId: string, type: string, payload: object) {
  const clock = await trx('chat_event_clock').where({ id: 1 }).increment('cursor', 1).returning('cursor');
  await trx('conversation_events').insert({ id: clock[0].cursor, conversation_id: conversationId, type, payload });
}
export async function updateState(trx: Knex.Transaction, c: ConversationRow, changes: object, context: StatusHistoryContext) {
  await trx('ai_jobs').where({ conversation_id: c.id }).whereIn('state', ['PENDING', 'PROCESSING']).update({ state: 'CANCELED', lease_token: null, lease_until: null });
  const [updated] = await trx<ConversationRow>('conversations').where({ id: c.id }).update({
    ...changes, state_version: c.state_version + 1, revision: c.revision + 1, bot_pending: false,
    ...(c.last_message_at ? {} : { last_message_at: new Date() }),
  }).returning('*');
  const visitor = await trx('chat_visitors').where({ id: c.visitor_id }).first();
  const conversation = serializeConversation({ ...updated!, display_name: visitor.display_name });
  const state = (row: ConversationRow): ConversationState => ({ status: row.status, mode: row.mode,
    assignedUserId: row.assigned_user_id, assignedName: row.assigned_name });
  const entry = await recordStatusChange(trx, c.id, state(c), state(updated!), updated!.state_version, context);
  await publishEvent(trx, c.id, 'conversation.updated', { conversation });
  await publishEvent(trx, c.id, 'status-history.created', { entry });
  return conversation;
}
export async function closeByVisitor(trx: Knex.Transaction, c: ConversationRow, visitorId: string, source: 'button' | 'message') {
  const visitor = await trx('chat_visitors').where({ id: visitorId }).first();
  const conversation = await updateState(trx, c, { status: 'CLOSED', closed_at: new Date() }, {
    action: 'VISITOR_CLOSE', actorType: 'VISITOR', actorName: visitor.display_name,
    reason: source === 'message' ? 'Khách gửi lệnh kt' : 'Khách chọn kết thúc hội thoại',
  });
  await audit(null, 'CONVERSATION_CLOSED_BY_VISITOR', c.id, { visitorId, source }, trx);
  return conversation;
}
export async function validateStaff(trx: Knex.Transaction, userId: number, sessionId: string) {
  const staff = await trx<UserRow>('users').where({ id: userId }).forShare().first();
  const session = await trx('auth_sessions').where({ id: sessionId, user_id: userId }).whereNull('revoked_at').where('expires_at', '>', new Date()).forShare().first();
  if (!staff || staff.status !== 'ACTIVE' || !session) throw new AppError(401, 'Phiên đăng nhập đã bị thu hồi');
  return staff;
}
export function requireOwner(c: ConversationRow, userId: number) {
  if (c.status !== 'OPEN') throw new AppError(409, 'Hội thoại đã kết thúc');
  if (c.mode !== 'HUMAN' || c.assigned_user_id !== userId) throw new AppError(409, 'Bạn cần nhận phụ trách hội thoại trước khi thao tác');
}
export function conversationQuery() {
  return db('conversations as c').join('chat_visitors as v', 'v.id', 'c.visitor_id').select('c.*', 'v.display_name');
}
export async function currentCursor(): Promise<string> {
  const row = await db('chat_event_clock').where({ id: 1 }).first();
  return String(row.cursor);
}
export async function getConversation(id: string) {
  const row = await conversationQuery().where('c.id', id).first<ConversationRow>();
  if (!row) throw new AppError(404, 'Không tìm thấy hội thoại');
  return row;
}
export async function snapshot(id: string, before?: number) {
  // Read cursor before the snapshot so concurrent commits are always replayable.
  const cursor = await currentCursor();
  const conversation = await getConversation(id);
  const query = db<MessageRow>('messages').where({ conversation_id: id });
  if (before) query.andWhere('sequence', '<', before);
  const rows = await query.orderBy('sequence', 'desc').limit(51);
  return { conversation: serializeConversation(conversation), messages: rows.slice(0,50).reverse().map(serializeMessage), hasMore: rows.length > 50, cursor };
}
export async function createWidgetSession(trialId?:string) {
  const token = randomBytes(48).toString('hex');
  const visitorId = randomUUID(), conversationId = randomUUID();
  const expiresAt = new Date(Date.now() + 7 * 86400000);
  await db.transaction(async trx => {
    if(trialId)await activeTrial(trx,trialId,true);
    await trx('chat_visitors').insert({ id: visitorId, token_hash: hashToken(token), display_name: `Khách ${conversationId.slice(0,6).toUpperCase()}`, expires_at: expiresAt });
    await trx('conversations').insert({ id: conversationId, visitor_id: visitorId,trial_id:trialId||null });
  });
  return { token, conversationId, expiresAt: expiresAt.toISOString() };
}
export async function sendMessage(conversationId: string, sender: Sender, input: { clientMessageId: string; body: string }) {
  const result = await db.transaction(async trx => {
    const scope=await trx('conversations').where({id:conversationId}).select('trial_id').first();
    if(scope?.trial_id){
      if(sender.kind==='staff')throw new AppError(404,'Không tìm thấy hội thoại');
      await activeTrial(trx,scope.trial_id,true);
    }
    let staff: UserRow | undefined;
    if (sender.kind === 'staff') {
      staff = await validateStaff(trx, sender.userId, sender.sessionId);
    }
    const conversation = await trx<ConversationRow>('conversations').where({ id: conversationId }).forUpdate().first();
    if (!conversation) throw new AppError(404, 'Không tìm thấy hội thoại');
    const visitor = await trx('chat_visitors').where({ id: conversation.visitor_id }).first();
    if (sender.kind === 'visitor' && (conversation.visitor_id !== sender.visitorId || !visitor || new Date(visitor.expires_at) <= new Date())) {
      throw new AppError(401, 'Phiên chat đã hết hạn');
    }
    const senderKey = sender.kind === 'visitor' ? `visitor:${sender.visitorId}` : `staff:${sender.userId}`;
    const existing = await trx<MessageRow>('messages').where({ conversation_id: conversationId, sender_key: senderKey, client_message_id: input.clientMessageId }).first();
    if (existing) {
      if (existing.body !== input.body) throw new AppError(409, 'Mã gửi đã được dùng cho nội dung khác, vui lòng gửi thành tin nhắn mới');
      return { message: serializeMessage(existing), conversation: serializeConversation({ ...conversation, display_name: visitor.display_name }), replayed: true };
    }
    if (conversation.status !== 'OPEN') throw new AppError(409, 'Hội thoại đã kết thúc');
    if (staff) requireOwner(conversation, staff.id);
    const [row] = await trx<MessageRow>('messages').insert({
      id: randomUUID(), conversation_id: conversationId, sequence: conversation.last_sequence + 1,
      client_message_id: input.clientMessageId, sender_key: senderKey,
      sender_type: sender.kind === 'visitor' ? 'VISITOR' : 'STAFF', sender_user_id: staff?.id || null,
      sender_name: staff?.full_name || visitor.display_name, body: input.body,
    }).returning('*');
    const endRequested = sender.kind === 'visitor' && input.body.trim().toLowerCase() === 'kt';
    const botPending = !endRequested && (conversation.bot_pending || (sender.kind === 'visitor' && conversation.mode === 'BOT'));
    const [updated] = await trx<ConversationRow>('conversations').where({ id: conversationId }).update({ last_sequence: row!.sequence, last_preview: input.body.slice(0,160), last_message_at: row!.created_at, revision: conversation.revision + 1, bot_pending: botPending }).returning('*');
    if (sender.kind === 'visitor' && conversation.mode === 'BOT' && !endRequested) {
      await trx('ai_jobs').insert({ id: randomUUID(), conversation_id: conversationId, source_message_id: row!.id, mode_version: conversation.state_version });
    }
    const summary = endRequested ? await closeByVisitor(trx, updated!, sender.visitorId, 'message')
      : serializeConversation({ ...updated!, display_name: visitor.display_name });
    const payload: MessageCreatedEvent = { conversation: summary, message: serializeMessage(row!) };
    if (staff) await audit(staff.id, 'MESSAGE_SENT', conversationId, { messageId: row!.id }, trx);
    await publishEvent(trx, conversationId, 'message.created', payload);
    return { message: payload.message, conversation: summary, replayed: false };
  });
  if (!result.replayed) chatChanges.emit('changed');
  return result;
}
