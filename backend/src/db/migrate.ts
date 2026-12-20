import knex from 'knex';
import path from 'node:path';
import { connection } from '../config/db';

async function main() {
  const migrator = knex({ client: 'pg', connection: {
    ...connection,
    user: process.env.DB_MIGRATION_USER || connection.user,
    password: process.env.DB_MIGRATION_PASSWORD || connection.password,
  }});
  try {
    const [, migrations] = await migrator.migrate.latest({
      directory: path.join(__dirname, 'migrations'),
      loadExtensions: [path.extname(__filename)],
    });
    await migrator.raw('REVOKE UPDATE, DELETE ON audit_events FROM ??', [connection.user]);
    console.log(`Database ${connection.database}: ${migrations.length} migration(s) applied.`);
  } finally { await migrator.destroy(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
