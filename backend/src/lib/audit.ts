import type { Knex } from 'knex';
import { db } from '../config/db';

export async function audit(actorId: number | null, action: string, targetId?: string | number, details: object = {}, trx: Knex | Knex.Transaction = db) {
  await trx('audit_events').insert({ actor_id: actorId, action, target_id: targetId == null ? null : String(targetId), details });
}
