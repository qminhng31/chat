import type { Knex } from 'knex';
import { DEFAULT_CHATBOT_SETTINGS } from '../../modules/chatbot-settings/contracts';

export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('chatbot_settings', t => {
    t.integer('id').primary(); t.integer('revision').notNullable().defaultTo(0);
    t.jsonb('settings').notNullable();
    t.integer('updated_by').nullable().references('id').inTable('users').onDelete('SET NULL');
    t.string('updated_by_name', 120).nullable();
    t.timestamp('updated_at', { useTz: true }).nullable();
  });
  await knex('chatbot_settings').insert({ id: 1, revision: 0, settings: DEFAULT_CHATBOT_SETTINGS });
  await knex.schema.createTable('chatbot_settings_history', t => {
    t.bigIncrements('id'); t.integer('revision').notNullable().unique();
    t.integer('actor_id').nullable().references('id').inTable('users').onDelete('SET NULL');
    t.string('actor_name', 120).notNullable();
    t.jsonb('previous_settings').notNullable(); t.jsonb('settings').notNullable(); t.jsonb('changed_fields').notNullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
  await knex.raw('ALTER TABLE chatbot_settings ADD CONSTRAINT chatbot_settings_singleton CHECK (id = 1 AND revision >= 0)');
}
export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTable('chatbot_settings_history'); await knex.schema.dropTable('chatbot_settings');
}
