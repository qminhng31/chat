import type { Knex } from 'knex';
import { hashPassword } from '../lib/password';

export async function createInitialAdmin(connection: Knex, resetPassword = false) {
  const passwordHash = await hashPassword('123');
  const existing = await connection('users').where({ code: '0000' }).first();
  if (existing) {
    if (resetPassword) {
      await connection('users').where({ id: existing.id }).update({
        role: 'ADMIN', status: 'ACTIVE', password_hash: passwordHash, updated_at: connection.fn.now(),
      });
      await connection('auth_sessions').where({ user_id: existing.id }).whereNull('revoked_at')
        .update({ revoked_at: connection.fn.now() });
    }
    return;
  }
  await connection('users').insert({
    code: '0000', email: 'admin@chat.local', phone: '+84900000001',
    full_name: 'Quản trị viên', role: 'ADMIN', status: 'ACTIVE', password_hash: passwordHash,
  });
}
