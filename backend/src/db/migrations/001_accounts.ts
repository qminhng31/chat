import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.raw('CREATE SEQUENCE user_code_seq START 1000 MAXVALUE 9999 NO CYCLE');
  await knex.schema.createTable('users', t => {
    t.increments('id').primary();
    t.specificType('code', 'varchar(4)').notNullable().unique()
      .defaultTo(knex.raw("lpad(nextval('user_code_seq')::text, 4, '0')"));
    t.string('email', 255).notNullable().unique();
    t.string('phone', 20).notNullable().unique();
    t.string('full_name', 120).notNullable();
    t.date('dob').nullable();
    t.string('gender', 10).nullable();
    t.string('password_hash', 255).notNullable();
    t.string('role', 10).notNullable().defaultTo('AGENT');
    t.string('status', 10).notNullable().defaultTo('ACTIVE');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
  await knex.raw(`ALTER TABLE users
    ADD CONSTRAINT users_code_format CHECK (code ~ '^[0-9]{4}$'),
    ADD CONSTRAINT users_role CHECK (role IN ('ADMIN','AGENT')),
    ADD CONSTRAINT users_status CHECK (status IN ('ACTIVE','DISABLED')),
    ADD CONSTRAINT users_gender CHECK (gender IN ('MALE','FEMALE','OTHER'))`);
  await knex.schema.createTable('auth_sessions', t => {
    t.uuid('id').primary();
    t.integer('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.string('refresh_token_hash', 64).notNullable().unique();
    t.string('ip', 64).nullable(); t.string('user_agent', 500).nullable();
    t.string('device_name', 160).notNullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('last_used_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('expires_at', { useTz: true }).notNullable();
    t.timestamp('revoked_at', { useTz: true }).nullable();
    t.index(['user_id', 'revoked_at']);
  });
  await knex.schema.createTable('account_verifications', t => {
    t.uuid('id').primary(); t.string('purpose', 10).notNullable();
    t.integer('user_id').nullable().references('id').inTable('users').onDelete('CASCADE');
    t.string('email', 255).notNullable(); t.string('phone', 20).notNullable();
    t.string('email_code_hash', 64).notNullable(); t.string('phone_code_hash', 64).notNullable();
    t.boolean('email_verified').notNullable().defaultTo(false);
    t.boolean('phone_verified').notNullable().defaultTo(false);
    t.integer('email_attempts').notNullable().defaultTo(0);
    t.integer('phone_attempts').notNullable().defaultTo(0);
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('expires_at', { useTz: true }).notNullable();
    t.timestamp('used_at', { useTz: true }).nullable();
    t.index(['email', 'purpose']); t.index('expires_at');
  });
  await knex.schema.createTable('auth_rate_limits', t => {
    t.string('key', 64).primary(); t.integer('attempts').notNullable();
    t.timestamp('window_end', { useTz: true }).notNullable();
  });
  await knex.schema.createTable('audit_events', t => {
    t.bigIncrements('id').primary();
    t.integer('actor_id').nullable().references('id').inTable('users').onDelete('SET NULL');
    t.string('action', 80).notNullable(); t.string('target_id', 80).nullable();
    t.jsonb('details').notNullable().defaultTo('{}');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index(['actor_id', 'created_at']);
  });
}

export async function down(knex: Knex): Promise<void> {
  for (const table of ['audit_events','auth_rate_limits','account_verifications','auth_sessions','users']) {
    await knex.schema.dropTableIfExists(table);
  }
  await knex.raw('DROP SEQUENCE IF EXISTS user_code_seq');
}
