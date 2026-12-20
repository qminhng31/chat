import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('chat_visitors', t => {
    t.uuid('id').primary();
    t.string('token_hash', 64).notNullable().unique();
    t.string('display_name', 80).notNullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('expires_at', { useTz: true }).notNullable();
  });
  await knex.schema.createTable('conversations', t => {
    t.uuid('id').primary();
    t.uuid('visitor_id').notNullable().unique().references('id').inTable('chat_visitors').onDelete('CASCADE');
    t.string('status', 10).notNullable().defaultTo('OPEN');
    t.string('mode', 20).notNullable().defaultTo('HUMAN');
    t.integer('last_sequence').notNullable().defaultTo(0);
    t.string('last_preview', 160).notNullable().defaultTo('');
    t.timestamp('last_message_at', { useTz: true }).nullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index(['last_message_at', 'id']);
  });
  await knex.raw(`ALTER TABLE conversations
    ADD CONSTRAINT conversations_status CHECK (status IN ('OPEN','CLOSED')),
    ADD CONSTRAINT conversations_mode CHECK (mode IN ('BOT','WAITING_HUMAN','HUMAN')),
    ADD CONSTRAINT conversations_sequence CHECK (last_sequence >= 0)`);
  await knex.schema.createTable('messages', t => {
    t.uuid('id').primary();
    t.uuid('conversation_id').notNullable().references('id').inTable('conversations').onDelete('CASCADE');
    t.integer('sequence').notNullable();
    t.uuid('client_message_id').notNullable();
    t.string('sender_key', 80).notNullable();
    t.string('sender_type', 10).notNullable();
    t.integer('sender_user_id').nullable().references('id').inTable('users').onDelete('SET NULL');
    t.string('sender_name', 120).notNullable();
    t.text('body').notNullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.unique(['conversation_id', 'sequence']);
    t.unique(['conversation_id', 'sender_key', 'client_message_id']);
  });
  await knex.raw(`ALTER TABLE messages
    ADD CONSTRAINT messages_sender_type CHECK (sender_type IN ('VISITOR','STAFF')),
    ADD CONSTRAINT messages_body CHECK (char_length(body) BETWEEN 1 AND 4000),
    ADD CONSTRAINT messages_sequence CHECK (sequence > 0)`);
  // A transactional clock serializes publication across conversations. A plain
  // bigserial cursor could skip events whose transactions commit out of order.
  await knex.schema.createTable('chat_event_clock', t => {
    t.integer('id').primary(); t.bigInteger('cursor').notNullable().defaultTo(0);
  });
  await knex('chat_event_clock').insert({ id: 1, cursor: 0 });
  await knex.schema.createTable('conversation_events', t => {
    t.bigInteger('id').primary();
    t.uuid('conversation_id').notNullable().references('id').inTable('conversations').onDelete('CASCADE');
    t.string('type', 40).notNullable();
    t.jsonb('payload').notNullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index(['conversation_id', 'id']);
  });
}

export async function down(knex: Knex): Promise<void> {
  for (const table of ['conversation_events','chat_event_clock','messages','conversations','chat_visitors']) {
    await knex.schema.dropTableIfExists(table);
  }
}
