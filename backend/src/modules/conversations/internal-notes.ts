import { randomUUID } from 'node:crypto';
import type { Knex } from 'knex';
import { audit } from '../../lib/audit';
import { publishEvent } from './conversations.service';
import type { InternalNote } from './contracts';

/** Called inside the transaction that owns the conversation lock. */
export async function saveSystemNote(trx: Knex.Transaction, conversationId: string, sourceKey: string,
  body: string, authorName = 'AI chatbot'): Promise<InternalNote | undefined> {
  const text = Array.from(body.trim()).slice(0, 4000).join('');
  if (!text) return;
  const [row] = await trx('internal_notes').insert({conversation_id:conversationId, author_user_id:null,
    author_name:authorName, client_note_id:randomUUID(), source_key:sourceKey, body:text})
    .onConflict(['conversation_id','source_key']).ignore().returning('*');
  if (!row) return;
  const note: InternalNote = {id:String(row.id),conversationId,authorUserId:null,authorName,
    clientNoteId:row.client_note_id,body:row.body,createdAt:new Date(row.created_at).toISOString()};
  await publishEvent(trx,conversationId,'note.created',{note});
  await audit(null,'INTERNAL_NOTE_CREATED',conversationId,{noteId:note.id,sourceKey},trx);
  return note;
}
