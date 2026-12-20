import type { Knex } from 'knex';
import { DEFAULT_WORKING_HOURS } from '../../modules/chatbot-settings/contracts';
export async function up(k:Knex):Promise<void>{
  await k.schema.createTable('chatbot_trials',t=>{
    t.uuid('id').primary();t.string('name',120).notNullable();t.string('status',10).notNullable().defaultTo('ACTIVE');
    t.jsonb('settings').notNullable();t.integer('revision').notNullable().defaultTo(0);
    t.integer('created_by').nullable().references('id').inTable('users').onDelete('SET NULL');t.string('created_by_name',120).notNullable();
    t.timestamp('created_at',{useTz:true}).notNullable().defaultTo(k.fn.now());t.timestamp('last_activity_at',{useTz:true}).notNullable().defaultTo(k.fn.now());
    t.timestamp('expires_at',{useTz:true}).notNullable();t.timestamp('updated_at',{useTz:true}).nullable();t.string('updated_by_name',120).nullable();
    t.timestamp('closed_at',{useTz:true}).nullable();t.string('closed_reason',10).nullable();t.index(['status','expires_at']);
  });
  await k.schema.alterTable('chatbot_settings_history',t=>{t.uuid('trial_id').nullable().references('id').inTable('chatbot_trials').onDelete('CASCADE');t.boolean('document_change').notNullable().defaultTo(false);t.dropUnique(['revision']);});
  await k.raw('CREATE UNIQUE INDEX chatbot_history_live_revision ON chatbot_settings_history(revision) WHERE trial_id IS NULL');
  await k.raw('CREATE UNIQUE INDEX chatbot_history_trial_revision ON chatbot_settings_history(trial_id,revision) WHERE trial_id IS NOT NULL');
  await k.schema.createTable('chatbot_assets',t=>{t.uuid('id').primary();t.string('scope_key',40).notNullable();t.string('name',200).notNullable();t.string('mime',80).notNullable();t.integer('size').notNullable();t.binary('data').notNullable();t.timestamp('created_at',{useTz:true}).notNullable().defaultTo(k.fn.now());});
  await k.schema.createTable('chatbot_documents',t=>{t.uuid('id').primary();t.string('scope_key',40).notNullable().index();t.string('category',20).notNullable();t.string('title',120).notNullable();t.text('content').notNullable();t.jsonb('assets').notNullable();t.integer('revision').notNullable();t.timestamp('deleted_at',{useTz:true}).nullable();t.string('updated_by_name',120).notNullable();t.timestamp('updated_at',{useTz:true}).notNullable().defaultTo(k.fn.now());});
  await k.schema.createTable('chatbot_document_versions',t=>{t.uuid('id').primary();t.uuid('document_id').notNullable().references('id').inTable('chatbot_documents').onDelete('CASCADE');t.integer('revision').notNullable();t.jsonb('snapshot').notNullable();t.string('actor_name',120).notNullable();t.timestamp('created_at',{useTz:true}).notNullable().defaultTo(k.fn.now());t.unique(['document_id','revision']);});
  await k.schema.alterTable('conversations',t=>{t.uuid('trial_id').nullable().references('id').inTable('chatbot_trials').onDelete('RESTRICT').index();t.boolean('requested_outside_hours').notNullable().defaultTo(false);t.timestamp('next_shift_at',{useTz:true}).nullable();t.text('handoff_notice').nullable();});
  await k('chatbot_settings').update({settings:k.raw("settings || jsonb_build_object('workingHours',?::jsonb)",[JSON.stringify(DEFAULT_WORKING_HOURS)])});
}
export async function down(k:Knex):Promise<void>{
  await k.schema.alterTable('conversations',t=>{t.dropColumn('trial_id');t.dropColumn('requested_outside_hours');t.dropColumn('next_shift_at');t.dropColumn('handoff_notice');});
  await k.schema.dropTable('chatbot_document_versions');await k.schema.dropTable('chatbot_documents');await k.schema.dropTable('chatbot_assets');
  await k.raw('DROP INDEX chatbot_history_live_revision');await k.raw('DROP INDEX chatbot_history_trial_revision');
  await k('chatbot_settings_history').whereNotNull('trial_id').delete();
  await k.schema.alterTable('chatbot_settings_history',t=>{t.dropColumn('trial_id');t.dropColumn('document_change');t.unique(['revision']);});await k.schema.dropTable('chatbot_trials');
}
