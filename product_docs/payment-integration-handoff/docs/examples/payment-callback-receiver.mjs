// Standalone partner-side example. Requires Node.js 20+ and npm install pg.
// HOSTAMI_CALLBACK_SECRET, DATABASE_URL and optional PORT (default 19100).
// Run the SQL below in the PARTNER database before starting this receiver:
// CREATE TABLE hostami_payment_inbox (
//   id uuid PRIMARY KEY, payload jsonb NOT NULL,
//   received_at timestamptz NOT NULL DEFAULT now(), processed_at timestamptz
// );
import { createServer } from "node:http"
import { createHmac, timingSafeEqual } from "node:crypto"
import { pathToFileURL } from "node:url"
import pg from "pg"

export function verifyHostamiSignature(secret, header, rawBody, now = Date.now()) {
    const match = /^t=(\d{1,12}),v1=([a-fA-F0-9]{64})$/.exec(header)
    if (!secret || !match || Math.abs(Math.floor(now / 1000) - Number(match[1])) > 300) return false
    const expected = createHmac("sha256", secret).update(`${match[1]}.`).update(rawBody).digest()
    return timingSafeEqual(expected, Buffer.from(match[2], "hex"))
}

export function createReceiver(pool, signingSecret) {
    return createServer(async (req, res) => {
        if (req.method !== "POST" || req.url !== "/webhooks/hostami/payments") return res.writeHead(404).end()
        try {
            const chunks = []; let size = 0
            for await (const chunk of req) {
                size += chunk.length
                if (size > 65536) { res.writeHead(413).end(); return }
                chunks.push(chunk)
            }
            const rawBody = Buffer.concat(chunks)
            if (!verifyHostamiSignature(signingSecret, String(req.headers["x-hostami-signature"] ?? ""), rawBody)) return res.writeHead(401).end()
            let event
            try { event = JSON.parse(rawBody.toString("utf8")) }
            catch { return res.writeHead(400).end() }
            if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(event.id ?? "") ||
                event.id !== req.headers["x-hostami-event-id"] || event.type !== "payment.succeeded" || event.data?.status !== "SUCCEEDED" ||
                event.data.currency !== "VND" || !Number.isSafeInteger(event.data.amount) || event.data.amount <= 0) return res.writeHead(400).end()
            // Commit before acknowledgement. Worker verifies IDs/amount against its own order
            // and calls Hostami to confirm booking, then marks processed_at. Duplicate events
            // return 204 too; worker business actions must also be idempotent.
            await pool.query("INSERT INTO hostami_payment_inbox(id,payload) VALUES ($1,$2::jsonb) ON CONFLICT(id) DO NOTHING", [event.id, JSON.stringify(event)])
            res.writeHead(204).end()
        } catch {
            // Do not log request secrets or database connection URLs.
            res.writeHead(503).end()
        }
    })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    if (!process.env.HOSTAMI_CALLBACK_SECRET || !process.env.DATABASE_URL) throw new Error("Set HOSTAMI_CALLBACK_SECRET and DATABASE_URL")
    const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 2000, query_timeout: 2000 })
    pool.on("error", () => console.error("Receiver database connection failed"))
    createReceiver(pool, process.env.HOSTAMI_CALLBACK_SECRET).listen(Number(process.env.PORT ?? 19100), "0.0.0.0", () => console.log("Hostami callback receiver started"))
}
