import { db } from '../../config/db';
import { AppError } from '../../lib/errors';
import { audit } from '../../lib/audit';
import { chatChanges, closeByVisitor, getConversation, publishEvent, requireOwner, serializeConversation, updateState, validateStaff, type ConversationRow } from './conversations.service';
import type { InternalNote, StatusHistoryAction } from './contracts';
import type { Knex } from 'knex';
import { activeTrial,scopedSettings } from '../chatbot-settings/runtime';
import { workingStatus } from '../chatbot-settings/contracts';
async function lockTrial(trx:Knex.Transaction,id:string,touch=false,staff=false){const scope=await trx('conversations').where({id}).select('trial_id').first();if(scope?.trial_id){if(staff)throw new AppError(404,'Không tìm thấy hội thoại');await activeTrial(trx,scope.trial_id,touch);}}

export type WorkflowAction = 'claim' | 'release' | 'return-to-bot' | 'close';
export async function requestHandoff(id: string, visitorId: string, reason = 'Khách yêu cầu gặp nhân viên') {
  const result = await db.transaction(async trx => {
    await lockTrial(trx,id,true);
    const c = await trx<ConversationRow>('conversations').where({ id, visitor_id: visitorId }).forUpdate().first();
    const visitor = await trx('chat_visitors').where({ id: visitorId }).where('expires_at', '>', new Date()).first();
    if (!c || !visitor) throw new AppError(401, 'Phiên chat đã hết hạn');
    if (c.status === 'CLOSED') throw new AppError(409, 'Hội thoại đã kết thúc');
    if (c.mode !== 'BOT') return serializeConversation({ ...c, display_name: visitor.display_name });
    const support=workingStatus(await scopedSettings(trx,c.trial_id));
    return updateState(trx, c, { mode: 'WAITING_HUMAN', waiting_since: new Date(), handoff_reason: reason,requested_outside_hours:!support.isOpen,next_shift_at:support.nextShiftAt,handoff_notice:support.notice }, {
      action: 'REQUEST_HANDOFF', actorType: 'VISITOR', actorName: visitor.display_name, reason,
    });
  });
  chatChanges.emit('changed');
  return result;
}
export async function closeWidgetConversation(id: string, visitorId: string) {
  const result = await db.transaction(async trx => {
    await lockTrial(trx,id,true);
    const c = await trx<ConversationRow>('conversations').where({ id, visitor_id: visitorId }).forUpdate().first();
    const visitor = await trx('chat_visitors').where({ id: visitorId }).where('expires_at', '>', new Date()).first();
    if (!c || !visitor) throw new AppError(401, 'Phiên chat đã hết hạn');
    if (c.status === 'CLOSED') return serializeConversation({ ...c, display_name: visitor.display_name });
    return closeByVisitor(trx, c, visitorId, 'button');
  });
  chatChanges.emit('changed');
  return result;
}
export async function changeWorkflow(id: string, userId: number, sessionId: string, action: WorkflowAction, expectedVersion: number, force = false) {
  const result = await db.transaction(async trx => {
    const user = await validateStaff(trx, userId, sessionId);await lockTrial(trx,id,false,true);
    const c = await trx<ConversationRow>('conversations').where({ id }).forUpdate().first();
    if (!c) throw new AppError(404, 'Không tìm thấy hội thoại');
    const visitor = await trx('chat_visitors').where({ id: c.visitor_id }).first();
    if (force && user.role !== 'ADMIN') throw new AppError(403, 'Chỉ quản trị viên được tiếp quản hội thoại của người khác');
    if (action === 'claim' && c.status === 'OPEN' && c.mode === 'HUMAN' && c.assigned_user_id === user.id) return serializeConversation({ ...c, display_name: visitor.display_name });
    if (c.state_version !== expectedVersion) throw new AppError(409, 'Hội thoại vừa thay đổi, vui lòng kiểm tra trạng thái mới rồi thử lại');
    if (c.status !== 'OPEN') throw new AppError(409, 'Hội thoại đã kết thúc');
    let changes: object;
    if (action === 'claim') {
      if (c.assigned_user_id && c.assigned_user_id !== user.id && !force) throw new AppError(409, 'Hội thoại đã có người phụ trách');
      changes = { mode: 'HUMAN', assigned_user_id: user.id, assigned_name: user.full_name, waiting_since: null };
    } else {
      requireOwner(c, user.id);
      changes = action === 'close' ? { status: 'CLOSED', closed_at: new Date() }
        : { mode: action === 'release' ? 'WAITING_HUMAN' : 'BOT', assigned_user_id: null, assigned_name: null,
            waiting_since: action === 'release' ? new Date() : null,
            handoff_reason: action === 'release' ? 'Nhân viên trả về hàng đợi' : null };
    }
    const historyActions: Record<WorkflowAction, StatusHistoryAction> = { claim: c.assigned_user_id && c.assigned_user_id !== user.id ? 'TAKEOVER' : 'CLAIM', release: 'RELEASE', 'return-to-bot': 'RETURN_TO_BOT', close: 'CLOSE' };
    const conversation = await updateState(trx, c, changes, {
      action: historyActions[action], actorType: 'STAFF', actorUserId: user.id, actorName: user.full_name,
    });
    await audit(user.id, `CONVERSATION_${action.toUpperCase().replaceAll('-', '_')}`, id, { previousOwnerId: c.assigned_user_id, force }, trx);
    return conversation;
  });
  chatChanges.emit('changed');
  return result;
}
function serializeNote(row: any): InternalNote {
  return { id: String(row.id), conversationId: row.conversation_id, authorUserId: row.author_user_id,
    authorName: row.author_name, clientNoteId: row.client_note_id, body: row.body, createdAt: new Date(row.created_at).toISOString() };
}
export async function listNotes(id: string, before?: string) {
  const conversation=await getConversation(id);
  if(conversation.trial_id)throw new AppError(404,'Không tìm thấy hội thoại');
  const query = db('internal_notes').where({ conversation_id: id });
  if (before) query.andWhere('id', '<', before);
  const rows = await query.orderBy('id', 'desc').limit(51);
  return { notes: rows.slice(0, 50).reverse().map(serializeNote), hasMore: rows.length > 50 };
}
export async function addNote(id: string, userId: number, sessionId: string, clientNoteId: string, body: string) {
  const result = await db.transaction(async trx => {
    const user = await validateStaff(trx, userId, sessionId);await lockTrial(trx,id,false,true);
    const c = await trx<ConversationRow>('conversations').where({ id }).forUpdate().first();
    if (!c) throw new AppError(404, 'Không tìm thấy hội thoại');
    const existing = await trx('internal_notes').where({ conversation_id: id, author_user_id: userId, client_note_id: clientNoteId }).first();
    if (existing) {
      if (existing.body !== body) throw new AppError(409, 'Mã ghi chú đã được dùng cho nội dung khác');
      return { note: serializeNote(existing), replayed: true };
    }
    if (c.status !== 'OPEN') throw new AppError(409, 'Hội thoại đã kết thúc');
    const [row] = await trx('internal_notes').insert({ conversation_id: id, author_user_id: userId, author_name: user.full_name, client_note_id: clientNoteId, body }).returning('*');
    const note = serializeNote(row);
    await publishEvent(trx, id, 'note.created', { note });
    await audit(userId, 'INTERNAL_NOTE_CREATED', id, { noteId: note.id }, trx);
    return { note, replayed: false };
  });
  if (!result.replayed) chatChanges.emit('changed');
  return result;
}
