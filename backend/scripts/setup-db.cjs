const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const dotenv = require('dotenv');
const { Client } = require('pg');

const backendDir = path.resolve(__dirname, '..');
const envPath = path.join(backendDir, '.env');
const existing = fs.existsSync(envPath) ? dotenv.parse(fs.readFileSync(envPath)) : {};
const argIndex = process.argv.indexOf('--reference-env');
let admin;
if (process.env.ADMIN_DATABASE_URL) {
  admin = { connectionString: process.env.ADMIN_DATABASE_URL };
} else if (argIndex >= 0 && process.argv[argIndex + 1]) {
  const reference = dotenv.parse(fs.readFileSync(path.resolve(process.argv[argIndex + 1])));
  admin = { host: reference.DB_HOST, port: Number(reference.DB_PORT || 5432), user: reference.DB_USER, password: reference.DB_PASSWORD, database: 'postgres' };
} else {
  throw new Error('Cần ADMIN_DATABASE_URL hoặc --reference-env <đường dẫn .env tham khảo>.');
}
const quote = value => '"' + value.replaceAll('"', '""') + '"';
const literal = value => "'" + value.replaceAll("'", "''") + "'";
const ownerPassword = existing.DB_MIGRATION_PASSWORD || crypto.randomBytes(32).toString('hex');
const appPassword = existing.DB_PASSWORD || crypto.randomBytes(32).toString('hex');

async function main() {
  const client = new Client({ ...admin, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    // Persist generated credentials before provisioning so an interrupted run can resume.
    if (!fs.existsSync(envPath)) {
      const settings = {
        NODE_ENV: 'development', HOST: '127.0.0.1', PORT: '4100',
        DB_HOST: client.host, DB_PORT: String(client.port), DB_NAME: 'chat',
        DB_USER: 'chat_app', DB_PASSWORD: appPassword,
        DB_MIGRATION_USER: 'chat_owner', DB_MIGRATION_PASSWORD: ownerPassword,
        DB_POOL_MAX: '5', JWT_SECRET: crypto.randomBytes(48).toString('hex'),
        ACCESS_TOKEN_TTL_SECONDS: '900', REFRESH_TOKEN_TTL_DAYS: '14',
        ALLOWED_ORIGINS: 'http://localhost:4300,http://127.0.0.1:4300,http://localhost:4301,http://127.0.0.1:4301',
        DEV_OTP: 'true', ALLOW_SIGNUP: 'true',
        API_KEY: '', AI_MODEL: '',
      };
      fs.writeFileSync(envPath, Object.entries(settings).map(([k,v]) => `${k}=${v}`).join('\n') + '\n', { mode: 0o600 });
    }
    const settings = dotenv.parse(fs.readFileSync(envPath));
    const { DB_NAME: databaseName, DB_USER: appRole, DB_MIGRATION_USER: ownerRole } = settings;
    if (![databaseName, appRole, ownerRole].every(value => typeof value === 'string' && /^[a-z_][a-z0-9_]{0,52}$/.test(value))
      || !/^chat(?:_[a-z0-9]+)*$/.test(databaseName) || appRole !== `${databaseName}_app` || ownerRole !== `${databaseName}_owner` || databaseName.endsWith('_test')) {
      throw new Error('Script chỉ cấp phát DB_NAME thuộc hệ thống chat, với role <DB_NAME>_app và <DB_NAME>_owner; DB_NAME không được kết thúc bằng _test.');
    }
    for (const [name, password] of [[ownerRole, ownerPassword], [appRole, appPassword]]) {
      const found = await client.query('SELECT 1 FROM pg_roles WHERE rolname=$1', [name]);
      if (!found.rowCount) {
        await client.query(`CREATE ROLE ${quote(name)} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD ${literal(password)}`);
      }
    }
    for (const database of [databaseName, `${databaseName}_test`]) {
      const found = await client.query('SELECT 1 FROM pg_database WHERE datname=$1', [database]);
      if (!found.rowCount) await client.query(`CREATE DATABASE ${quote(database)} OWNER ${quote(ownerRole)}`);
      const owned = await client.query('SELECT pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname=$1', [database]);
      if (owned.rows[0].owner !== ownerRole) throw new Error(`${database} đã có owner khác; không thay đổi database đó.`);
      await client.query(`REVOKE ALL ON DATABASE ${quote(database)} FROM PUBLIC`);
      await client.query(`GRANT CONNECT ON DATABASE ${quote(database)} TO ${quote(appRole)}`);
      const target = new Client({ ...admin, database, connectionString: undefined,
        host: client.host, port: client.port, user: client.user, password: client.password });
      await target.connect();
      try {
        await target.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
        await target.query(`GRANT USAGE ON SCHEMA public TO ${quote(appRole)}`);
        await target.query(`ALTER DEFAULT PRIVILEGES FOR ROLE ${quote(ownerRole)} IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${quote(appRole)}`);
        await target.query(`ALTER DEFAULT PRIVILEGES FOR ROLE ${quote(ownerRole)} IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${quote(appRole)}`);
        console.log(`${database}: database and dedicated roles ready.`);
      } finally { await target.end(); }
    }
    const testPath = path.join(backendDir, '.env.test');
    if (!fs.existsSync(testPath)) {
      fs.writeFileSync(testPath, Object.entries({ ...settings, NODE_ENV: 'test', DB_NAME: `${databaseName}_test`, API_KEY: '', AI_MODEL: '' })
        .map(([k,v]) => `${k}=${v}`).join('\n') + '\n', { mode: 0o600 });
    }
  } finally { await client.end(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
