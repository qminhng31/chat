import type { Knex } from 'knex';
import { db } from '../../config/db';
import type { ConversationState, StatusHistoryContext, StatusHistoryEntry, StatusHistorySnapshot } from './contracts';

const action = 'CONVERSATION_STATE_CHANGED';
type HistoryDetails = Omit<StatusHistoryEntry, 'id' | 'conversationId' | 'actorUserId' | 'createdAt'>;
interface HistoryRow {
  id: string; action: string; target_id: string; actor_id: number | null; details: HistoryDetails; created_at: Date;
}
function serializeEntry(row: HistoryRow): StatusHistoryEntry {
  return { ...row.details, id: String(row.id), conversationId: row.target_id,
    actorUserId: row.actor_id, createdAt: new Date(row.created_at).toISOString() };
}

export async function recordStatusChange(trx: Knex.Transaction, conversationId: string, previousState: ConversationState,
  nextState: ConversationState, stateVersion: number, context: StatusHistoryContext): Promise<StatusHistoryEntry> {
  const details: HistoryDetails = { action: context.action, actorType: context.actorType, actorName: context.actorName,
    previousState, nextState, stateVersion, reason: context.reason || null };
  const [row] = await trx<HistoryRow>('audit_events').insert({
    actor_id: context.actorUserId ?? null, action, target_id: conversationId, details,
  }).returning('*');
  return serializeEntry(row!);
}

export async function listStatusHistory(conversationId: string, before?: string): Promise<StatusHistorySnapshot> {
  const query = db<HistoryRow>('audit_events').where({ action, target_id: conversationId });
  if (before) query.andWhere('id', '<', before);
  const rows = await query.orderBy('id', 'desc').limit(51);
  return { entries: rows.slice(0, 50).map(serializeEntry), hasMore: rows.length > 50 };
}
