import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.raw('ALTER TABLE users ALTER COLUMN code DROP DEFAULT');
  await knex.raw('DROP SEQUENCE user_code_seq');
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('CREATE SEQUENCE user_code_seq START 1000 MAXVALUE 9999 NO CYCLE');
  const result = await knex.raw('SELECT COALESCE(MAX(code::integer), 0) AS maximum FROM users');
  const maximum = Number(result.rows[0].maximum);
  await knex.raw("SELECT setval('user_code_seq', ?, ?)", [Math.max(1000, maximum), maximum >= 1000]);
  await knex.raw("ALTER TABLE users ALTER COLUMN code SET DEFAULT lpad(nextval('user_code_seq')::text, 4, '0')");
}
