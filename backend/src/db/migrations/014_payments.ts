import type { Knex } from 'knex';

export async function up(k: Knex): Promise<void> {
  await k.schema.createTable('pms_payments', t => {
    t.uuid('id').primary();
    t.uuid('conversation_id').notNullable().references('id').inTable('conversations').onDelete('CASCADE');
    t.string('listing_url', 1000).notNullable();
    t.string('external_id', 128).notNullable();
    t.string('hold_id', 128).nullable();
    t.string('reservation_id', 128).nullable();
    t.jsonb('payment').notNullable();
    t.timestamp('link_sent_at', { useTz: true }).nullable();
    t.jsonb('confirmation_request').nullable();
    t.timestamp('confirmation_started_at', { useTz: true }).nullable();
    t.boolean('confirmation_uncertain').notNullable().defaultTo(false);
    t.timestamp('next_attempt_at', { useTz: true }).notNullable().defaultTo(k.fn.now());
    t.timestamp('lease_until', { useTz: true }).nullable();
    t.uuid('lease_token').nullable();
    t.string('error_code', 100).nullable();
    t.timestamp('processed_at', { useTz: true }).nullable();
    t.index(['processed_at', 'next_attempt_at']);
  });
  await k.schema.createTable('pms_payment_events', t => {
    t.uuid('id').primary();
    t.jsonb('payload').notNullable();
    t.timestamp('received_at', { useTz: true }).notNullable().defaultTo(k.fn.now());
    t.timestamp('processed_at', { useTz: true }).nullable();
    t.index(['processed_at']);
  });
}

export async function down(k: Knex): Promise<void> {
  await k.schema.dropTable('pms_payment_events');
  await k.schema.dropTable('pms_payments');
}
