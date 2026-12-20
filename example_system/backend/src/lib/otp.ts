import bcrypt from "bcrypt";

export function genOtp6(): string {
  return Math.floor(100000 + Math.random() * 900000).toString();
}

export async function hashOtp(code: string): Promise<string> {
  return bcrypt.hash(code, 12);
}

export async function compareOtp(code: string, hash: string): Promise<boolean> {
  return bcrypt.compare(code, hash);
}