import { db } from '../config/db';
import { createInitialAdmin } from './initial-admin';

async function main() {
  try {
    await createInitialAdmin(db);
    console.log('Initial admin ready: 0000. Existing credentials preserved.');
  } finally { await db.destroy(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
