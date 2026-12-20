import type { Knex } from 'knex';
import { createInitialAdmin } from '../initial-admin';

export async function up(knex: Knex): Promise<void> {
  await createInitialAdmin(knex, true);
}

export async function down(_knex: Knex): Promise<void> {
  // Keep the account and its audit references when rolling back schema changes.
}
