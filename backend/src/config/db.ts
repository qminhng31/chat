import knex from 'knex';
import { env } from './env';

export const connection = {
  host: env.dbHost, port: env.dbPort, database: env.dbName,
  user: env.dbUser, password: env.dbPassword,
  connectionTimeoutMillis: 5000,
};
export const db = knex({
  client: 'pg', connection,
  pool: { min: 0, max: Number(process.env.DB_POOL_MAX || 5) },
  acquireConnectionTimeout: 5000,
});
