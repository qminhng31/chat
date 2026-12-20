import knex from "knex";

export const db = knex({
  client: "pg",
  connection: {
    host: process.env.DB_HOST as string,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USER as string,
    password: process.env.DB_PASSWORD as string,
    database: "hostami",
  },
  pool: { min: 2, max: 10 },
});