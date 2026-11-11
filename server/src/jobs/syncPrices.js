import cron from "node-cron";
import { syncPrices } from "../services/priceSync.js";
import { SystemLog } from "../models/SystemLog.js";

// Hourly, at :17 so it doesn't pile onto the :00 balance reconciliation.
// See services/priceSync.js for what a run does.
export function startPriceSync() {
  cron.schedule("17 * * * *", async () => {
    try {
      await syncPrices({ trigger: "schedule" });
    } catch (err) {
      console.error("Price sync failed:", err.message);
      SystemLog.create({ level: "error", source: "priceSync", message: err.message }).catch(() => {});
    }
  });
}
