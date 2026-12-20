import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import type { Knex } from 'knex';

const configured = dotenv.parse(readFileSync(path.resolve(__dirname, '../../.env.test'))).DB_NAME;
export function assertTestDatabase(actual: string) {
  assert.ok(configured?.endsWith('_test'), 'Tests require a dedicated database ending in _test');
  assert.equal(actual, configured, 'Tests may only mutate the configured test database');
}

export async function migrateTestDatabase(owner: Knex) {
  assertTestDatabase((await owner.raw('SELECT current_database() AS name')).rows[0].name);
  await owner.migrate.latest({
    directory: path.resolve(__dirname, '../../src/db/migrations'), loadExtensions: ['.ts'],
  });
}
