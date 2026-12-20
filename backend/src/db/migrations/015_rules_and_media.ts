import type { Knex } from 'knex';

export async function up(k: Knex): Promise<void> {
  await k.schema.alterTable('messages', t => { t.jsonb('attachments').notNullable().defaultTo('[]'); });
  await k.raw("ALTER TABLE messages ADD CONSTRAINT messages_attachments_array CHECK (jsonb_typeof(attachments) = 'array')");
  await k.raw('ALTER TABLE internal_notes ALTER COLUMN author_user_id DROP NOT NULL');
  await k.schema.alterTable('internal_notes', t => {
    t.string('source_key', 200).nullable();
    t.unique(['conversation_id', 'source_key']);
  });
  // Retain executing/unknown operations for reconciliation and audit.
  await k('pms_actions').where({state:'PENDING'})
    .whereIn('tool_name',['pms_create_booking_request','pms_cancel_reservation','pms_update_reservation'])
    .update({state:'CANCELLED',updated_at:k.fn.now()});
}

export async function down(k: Knex): Promise<void> {
  await k.schema.alterTable('messages', t => t.dropColumn('attachments'));
  await k.schema.alterTable('internal_notes', t => {t.dropUnique(['conversation_id','source_key']);t.dropColumn('source_key');});
  // Nullable authors preserve recorded system notes when rolling back.
}
