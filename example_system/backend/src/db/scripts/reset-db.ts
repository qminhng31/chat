import { Client } from "pg"
import "dotenv/config"

async function reset() {
    const client = new Client({
        host: process.env.DB_HOST,
        port: Number(process.env.DB_PORT || 5432),
        user: process.env.DB_USER,
        password: String(process.env.DB_PASSWORD || ""),
        database: process.env.DB_NAME,
    })

    await client.connect()

    try {
        console.log("Đang drop schema...")

        await client.query(`DROP SCHEMA public CASCADE;`)
        await client.query(`CREATE SCHEMA public;`)

        console.log("Đã reset schema")
    } catch (err) {
        console.error("Lỗi reset DB:", err)
        process.exit(1)
    } finally {
        await client.end()
    }
}

reset()