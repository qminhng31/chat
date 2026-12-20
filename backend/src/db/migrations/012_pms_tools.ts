import type { Knex } from 'knex';

export async function up(k:Knex):Promise<void> {
  await k.schema.createTable('pms_resources',t=>{
    t.uuid('conversation_id').notNullable().references('id').inTable('conversations').onDelete('CASCADE');
    t.string('listing_url',1000).notNullable();
    t.string('kind',20).notNullable();t.string('resource_id',128).notNullable();
    t.jsonb('identity').nullable();t.boolean('lookup_only').notNullable().defaultTo(false);
    t.timestamp('last_polled_at',{useTz:true}).nullable();t.jsonb('last_poll_result').nullable();
    t.timestamp('created_at',{useTz:true}).notNullable().defaultTo(k.fn.now());
    t.primary(['conversation_id','kind','resource_id']);
  });
  await k.schema.createTable('pms_actions',t=>{
    t.uuid('id').primary();
    t.uuid('conversation_id').notNullable().references('id').inTable('conversations').onDelete('CASCADE');
    t.uuid('proposed_job_id').notNullable().unique().references('id').inTable('ai_jobs').onDelete('CASCADE');
    t.uuid('executed_job_id').nullable().references('id').inTable('ai_jobs').onDelete('SET NULL');
    t.string('listing_url',1000).notNullable();t.string('tool_name',80).notNullable();
    t.jsonb('arguments').notNullable();t.jsonb('request').notNullable();t.text('summary').notNullable();
    t.string('state',20).notNullable().defaultTo('PENDING');t.jsonb('result').nullable();
    t.timestamp('created_at',{useTz:true}).notNullable().defaultTo(k.fn.now());
    t.timestamp('started_at',{useTz:true}).nullable();t.timestamp('updated_at',{useTz:true}).notNullable().defaultTo(k.fn.now());
    t.index(['conversation_id','state','created_at']);
  });
  await k.raw("ALTER TABLE pms_actions ADD CONSTRAINT pms_action_state CHECK (state IN ('PENDING','EXECUTING','DONE','FAILED','UNKNOWN','CANCELLED'))");
  await k.raw("CREATE UNIQUE INDEX pms_one_pending_action ON pms_actions(conversation_id) WHERE state = 'PENDING'");
}
export async function down(k:Knex):Promise<void> {
  await k.schema.dropTable('pms_actions');await k.schema.dropTable('pms_resources');
}
