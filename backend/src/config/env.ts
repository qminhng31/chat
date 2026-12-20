import dotenv from 'dotenv';
import path from 'node:path';

const backendDirectory = path.resolve(__dirname, '../..');
const envFiles = process.env.NODE_ENV === 'test' ? ['.env.test']
  : process.env.NODE_ENV === 'production' ? ['.env.production', '.env'] : ['.env'];
dotenv.config({ path: envFiles.map(file => path.join(backendDirectory, file)), quiet: true });

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Thiếu cấu hình ${name}. Xem backend/.env.example.`);
  return value;
}

const production = process.env.NODE_ENV === 'production';
const trustedProxies = process.env.TRUST_PROXY?.trim() || 'loopback';
if (trustedProxies === 'true' || /^\d+$/.test(trustedProxies)) {
  throw new Error('TRUST_PROXY cần là false hoặc danh sách IP/CIDR của reverse proxy.');
}

const aiTimeoutMs = Number(process.env.AI_TIMEOUT_MS || 60000);
if (!Number.isInteger(aiTimeoutMs) || aiTimeoutMs < 1000 || aiTimeoutMs > 120000) {
  throw new Error('AI_TIMEOUT_MS cần là số nguyên từ 1000 đến 120000.');
}
const pmsTimeoutMs=Number(process.env.PMS_TIMEOUT_MS || 8000);
if (!Number.isInteger(pmsTimeoutMs)||pmsTimeoutMs<100||pmsTimeoutMs>30000) throw new Error('PMS_TIMEOUT_MS cần từ 100 đến 30000.');

export const env = {
  production,
  host: process.env.HOST || '127.0.0.1',
  port: Number(process.env.PORT || 4100),
  trustProxy: trustedProxies === 'false' ? false as const : trustedProxies.split(',').map(value => value.trim()).filter(Boolean),
  dbHost: required('DB_HOST'), dbPort: Number(process.env.DB_PORT || 5432),
  dbName: required('DB_NAME'), dbUser: required('DB_USER'), dbPassword: required('DB_PASSWORD'),
  jwtSecret: required('JWT_SECRET'),
  accessTtl: Number(process.env.ACCESS_TOKEN_TTL_SECONDS || 900),
  refreshDays: Number(process.env.REFRESH_TOKEN_TTL_DAYS || 14),
  devOtp: !production && process.env.DEV_OTP === 'true',
  allowSignup: !production && process.env.ALLOW_SIGNUP === 'true',
  aiApiKey: process.env.API_KEY?.trim() || '',
  aiModel: process.env.AI_MODEL?.trim() || '',
  aiTimeoutMs,
  pmsListingUrl: process.env.PMS_LISTING_URL?.trim() || '',
  pmsApiKey: process.env.PMS_API_KEY?.trim() || '',
  pmsScopes: (process.env.PMS_SCOPES || 'availability:read,rates:read').split(',').map(s=>s.trim()).filter(Boolean),
  pmsWritesEnabled: process.env.PMS_WRITES_ENABLED==='true',
  pmsTimeoutMs,
  hostamiCallbackSecret: process.env.HOSTAMI_CALLBACK_SECRET?.trim() || '',
  allowedOrigins: (process.env.ALLOWED_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean),
};
if (env.jwtSecret.length < 32) throw new Error('JWT_SECRET cần ít nhất 32 ký tự.');
if (production && env.pmsWritesEnabled && (!env.pmsListingUrl || !env.pmsApiKey || !env.hostamiCallbackSecret)) {
  throw new Error('PMS ghi ở production cần PMS_LISTING_URL, PMS_API_KEY và HOSTAMI_CALLBACK_SECRET. Chạy npm run pms:callback:setup rồi cấu hình cùng secret trên Hostami.');
}
