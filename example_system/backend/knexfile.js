require("dotenv").config()

/** @type {import('knex').Knex.Config} */
module.exports = {
    development: {
        client: "pg",
        connection: {
            host: process.env.DB_HOST,
            port: Number(process.env.DB_PORT),
            user: process.env.DB_USER,
            password: process.env.DB_PASSWORD,
            database: process.env.DB_NAME,
        },
        pool: {
            min: 2,
            max: 10,
        },
        migrations: {
            directory: "./src/db/migrations",
            extension: "ts",
            loadExtensions: [".ts"],
        },
    },
}