import { AlertThrottle } from "../models/AlertThrottle.js";
import { SystemLog } from "../models/SystemLog.js";
import { resolveAdminAlertEmail, sendPurchaseFailureAlert } from "./email.js";

// A provider outage can fail dozens of purchases within seconds — SystemLog
// still records every single one (see below), this only caps how often the
// admin's inbox hears about it, so one bad Maskawasub afternoon doesn't burn
// through the 90-100/day Resend quota that every other email in this app
// also depends on.
const ALERT_COOLDOWN_MS = 15 * 60 * 1000;

// Atomic upsert, same idiom as services/wallet.js's duplicate-reference
// handling: the filter only matches a doc that's either missing or past
// cooldown, so a concurrent call that's still within the window collides
// with the unique index on `key` and throws E11000 instead of a second
// email going out.
async function shouldAlert(key) {
  const cutoff = new Date(Date.now() - ALERT_COOLDOWN_MS);
  try {
    await AlertThrottle.findOneAndUpdate(
      { key, $or: [{ lastSentAt: { $lt: cutoff } }, { lastSentAt: { $exists: false } }] },
      { $set: { key, lastSentAt: new Date() } },
      { upsert: true }
    );
    return true;
  } catch (err) {
    if (err.code === 11000) return false; // still within cooldown
    throw err;
  }
}

// Called from routes/vtu.js's debitThenPurchase whenever a Maskawasub/VTpass
// purchase fails — always logs the raw provider detail to SystemLog (so
// Admin → Cron Jobs & Logs has the full, un-throttled history), and
// separately, throttled, emails the admin. Never throws — a broken alert
// path must not turn into a second error on top of the purchase failure
// that's already being handled.
export async function reportPurchaseFailure({ provider, product, uid, reference, rawMessage }) {
  try {
    await SystemLog.create({
      level: "error",
      source: `vtuPurchase:${provider}`,
      message: `${product} failed for user ${uid} (ref ${reference}): ${rawMessage}`,
    });

    if (await shouldAlert(`purchase-failure:${provider}`)) {
      const to = await resolveAdminAlertEmail();
      if (to) await sendPurchaseFailureAlert(to, { provider, product, uid, reference, rawMessage });
    }
  } catch (err) {
    console.error("reportPurchaseFailure failed:", err.message);
  }
}
