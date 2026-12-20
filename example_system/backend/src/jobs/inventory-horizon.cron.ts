import cron from "node-cron"
import { db } from "../config/db"
import { ensureInventoryHorizonVN, insertDailyInventoryTailVN } from "../lib/inventory-days"

const VN_TZ = "Asia/Ho_Chi_Minh"

let running = false

type StartInventoryCronOptions = {
    numberOfDays?: number
    runOnStartup?: boolean
}

export function startInventoryHorizonCron(opts: StartInventoryCronOptions = {}) {
    const numberOfDays =
        Number.isFinite(opts.numberOfDays as any) && Number(opts.numberOfDays) > 0
            ? Number(opts.numberOfDays)
            : 365

    const runOnStartup = opts.runOnStartup !== false

    const runEnsure = async () => {
        if (running) return
        running = true
        const startedAt = Date.now()

        try {
            const result = await db.transaction(async (trx) => {
                return ensureInventoryHorizonVN(trx, { numberOfDays })
            })

            console.log(
                `[inventory] ensure ok horizonTo=${result.horizonTo} listings=${result.listingsProcessed} inserted=${result.rowsInserted} ms=${Date.now() - startedAt}`
            )
        } catch (err: any) {
            console.error(
                `[inventory] ensure fail ms=${Date.now() - startedAt} err=${err?.message || String(err)}`
            )
        } finally {
            running = false
        }
    }

    const runDailyTail = async () => {
        if (running) return
        running = true
        const startedAt = Date.now()

        try {
            const result = await db.transaction(async (trx) => {
                return insertDailyInventoryTailVN(trx, numberOfDays)
            })

            console.log(
                `[inventory] daily-tail ok day=${result.dayInserted} listings=${result.listingsProcessed} inserted=${result.rowsInserted} ms=${Date.now() - startedAt}`
            )
        } catch (err: any) {
            console.error(
                `[inventory] daily-tail fail ms=${Date.now() - startedAt} err=${err?.message || String(err)}`
            )
        } finally {
            running = false
        }
    }

    // 1) Khi server start: heal để bù thiếu
    if (runOnStartup) {
        setTimeout(() => void runEnsure(), 0)
    }

    // 2) insert 1 ngày cuối horizon mỗi ngỳa vào 0:02
    const dailyTailTask = cron.schedule(
        "2 0 * * *",
        () => void runDailyTail(),
        { timezone: VN_TZ }
    )

    // 3) Heal 1 lần/ngày vào 0:10
    const dailyHealTask = cron.schedule(
        "10 0 * * *",
        () => void runEnsure(),
        { timezone: VN_TZ }
    )

    dailyTailTask.start()
    dailyHealTask.start()

    console.log(`[inventory] scheduled daily-insert 00:02 + daily-heal 00:10 tz=${VN_TZ}`)

    return {
        stop: () => {
            dailyTailTask.stop()
            dailyHealTask.stop()
        },
        runEnsureNow: () => runEnsure(),
        runDailyTailNow: () => runDailyTail(),
    }
}