import cron from "node-cron";
import { WebhookDelivery } from "../models/WebhookDelivery.js";
import { attemptDelivery } from "../services/webhooks.js";
import { SystemLog } from "../models/SystemLog.js";

// Runs every minute — deliberately more frequent than jobs/reconcileVtu.js's
// 5-minute sweep, since a webhook's whole point is faster-than-polling
// notification. Picks up first attempts (nextAttemptAt defaults to "now" on
// creation) and due retries in the same query.
export function startWebhookDelivery() {
  cron.schedule("* * * * *", async () => {
    const due = await WebhookDelivery.find({
      status: "pending",
      nextAttemptAt: { $lte: new Date() },
    }).limit(50);

    for (const delivery of due) {
      try {
        await attemptDelivery(delivery);
      } catch (err) {
        console.error(`Webhook delivery failed for ${delivery.reference}:`, err.message);
        await SystemLog.create({ level: "error", source: "deliverWebhooks", message: `${delivery.reference}: ${err.message}` }).catch(() => {});
      }
    }
  });
}
