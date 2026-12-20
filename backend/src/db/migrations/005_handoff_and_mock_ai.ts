import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable('conversations', t => {
    t.string('mode', 20).notNullable().defaultTo('BOT').alter();
    t.integer('assigned_user_id').nullable().references('id').inTable('users').onDelete('RESTRICT');
    t.string('assigned_name', 120).nullable();
    t.timestamp('waiting_since', { useTz: true }).nullable();
    t.string('handoff_reason', 200).nullable();
    t.timestamp('closed_at', { useTz: true }).nullable();
    t.integer('state_version').notNullable().defaultTo(0);
    t.integer('revision').notNullable().defaultTo(0);
    t.boolean('bot_pending').notNullable().defaultTo(false);
    t.index(['status', 'mode', 'assigned_user_id']);
  });
  await knex('conversations').where({ mode: 'HUMAN' }).update({ mode: 'BOT' });
  await knex.raw(`ALTER TABLE conversations ADD CONSTRAINT conversations_owner CHECK
    ((mode = 'HUMAN' AND assigned_user_id IS NOT NULL) OR (mode <> 'HUMAN' AND assigned_user_id IS NULL))`);
  await knex.raw(`ALTER TABLE messages DROP CONSTRAINT messages_sender_type,
    ADD CONSTRAINT messages_sender_type CHECK (sender_type IN ('VISITOR','STAFF','BOT'))`);
  await knex.schema.createTable('internal_notes', t => {
    t.bigIncrements('id');
    t.uuid('conversation_id').notNullable().references('id').inTable('conversations').onDelete('CASCADE');
    t.integer('author_user_id').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.string('author_name', 120).notNullable();
    t.uuid('client_note_id').notNullable();
    t.text('body').notNullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.unique(['conversation_id', 'author_user_id', 'client_note_id']);
    t.index(['conversation_id', 'id']);
  });
  await knex.raw(`ALTER TABLE internal_notes ADD CONSTRAINT notes_body CHECK (char_length(body) BETWEEN 1 AND 4000)`);
  await knex.schema.createTable('ai_jobs', t => {
    t.uuid('id').primary();
    t.uuid('conversation_id').notNullable().references('id').inTable('conversations').onDelete('CASCADE');
    t.uuid('source_message_id').notNullable().unique().references('id').inTable('messages').onDelete('CASCADE');
    t.integer('mode_version').notNullable();
    t.string('state', 16).notNullable().defaultTo('PENDING');
    t.integer('attempts').notNullable().defaultTo(0);
    t.uuid('lease_token').nullable();
    t.timestamp('lease_until', { useTz: true }).nullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index(['state', 'lease_until', 'created_at']);
  });
  await knex.raw(`ALTER TABLE ai_jobs ADD CONSTRAINT ai_job_state CHECK (state IN ('PENDING','PROCESSING','DONE','CANCELED'))`);
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTable('ai_jobs');
  await knex.schema.dropTable('internal_notes');
  await knex.raw('ALTER TABLE conversations DROP CONSTRAINT conversations_owner');
  await knex('conversations').update({ mode: 'HUMAN' });
  await knex.schema.alterTable('conversations', t => {
    t.string('mode', 20).notNullable().defaultTo('HUMAN').alter();
    for (const column of ['assigned_user_id', 'assigned_name', 'waiting_since', 'handoff_reason', 'closed_at', 'state_version', 'revision', 'bot_pending']) t.dropColumn(column);
  });
  await knex('messages').where({ sender_type: 'BOT' }).delete();
  await knex.raw(`ALTER TABLE messages DROP CONSTRAINT messages_sender_type,
    ADD CONSTRAINT messages_sender_type CHECK (sender_type IN ('VISITOR','STAFF'))`);
}
