import bcrypt from 'bcrypt';
import { createHash } from 'node:crypto';

const prefix = '$bcrypt-sha256$';

function digest(password: string): string {
  // Encode the full password into 44 ASCII bytes before bcrypt's 72-byte cutoff.
  return createHash('sha256').update(password, 'utf8').digest('base64');
}

export async function hashPassword(password: string): Promise<string> {
  return prefix + await bcrypt.hash(digest(password), 12);
}

export function verifyPassword(password: string, hash: string): Promise<boolean> {
  if (hash.startsWith(prefix)) return bcrypt.compare(digest(password), hash.slice(prefix.length));
  // Existing accounts and development seeds retain their original bcrypt hashes.
  return bcrypt.compare(password, hash);
}
