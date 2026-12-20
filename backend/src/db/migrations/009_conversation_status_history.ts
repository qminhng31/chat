import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable('audit_events', t => {
    t.index(['action', 'target_id', 'id'], 'audit_events_conversation_history_idx');
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable('audit_events', t => {
    t.dropIndex([], 'audit_events_conversation_history_idx');
  });
}
