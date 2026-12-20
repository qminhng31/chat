import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable('users',t=>t.uuid('avatar_version').nullable());
  await knex.schema.createTable('user_avatars',t=>{
    t.integer('user_id').primary().references('id').inTable('users').onDelete('CASCADE');
    t.binary('data').notNullable(); t.string('mime',30).notNullable();
    t.timestamp('updated_at',{useTz:true}).notNullable().defaultTo(knex.fn.now());
  });
  await knex.schema.alterTable('account_verifications',t=>{
    t.string('base_email',255).nullable(); t.string('base_phone',20).nullable();
  });
}
export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable('account_verifications',t=>{t.dropColumn('base_email');t.dropColumn('base_phone');});
  await knex.schema.dropTable('user_avatars');
  await knex.schema.alterTable('users',t=>t.dropColumn('avatar_version'));
}
