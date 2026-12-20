import "dotenv/config";
import { createApp } from "./app";
import { db } from "./config/db";
import { startInventoryHorizonCron } from "./jobs/inventory-horizon.cron";

const PORT = 3000;

const app = createApp();

app.listen(PORT, () => {
  console.log(`Backend running at http://localhost:${PORT}`);
});

async function testDb() {
  try {
    const res = await db.raw("select current_database()");
    console.log("DB:", res.rows[0].current_database);
  } catch (err) {
    console.error("DB connection eror:", err);
    process.exit(1);
  }
}

testDb()


startInventoryHorizonCron({
  numberOfDays: 365,
  runOnStartup: true,
})